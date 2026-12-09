import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomUUID } from "crypto";
import { EntityManager, IsNull, Not, Repository } from "typeorm";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { CodeSourceEntity } from "../entities/code-source.entity";
import { releaseAddress, releaseImageRepository } from "../codesource/release-source";
import { AppManifest, parseAppManifest, safeManifestIssueField } from "../manifest/manifest";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { UserType } from "../../../shared/enums/user.enum";
import { ManagedRepositoriesService } from "../repositories/managed-repositories.service";
import { DeployIntegrationService } from "../orchestration/integration-gate.service";
import { DeploymentEntity } from "../entities/deployment.entity";
import { serviceRegistrationTransaction } from "../../service-ops/service-registration";
import { deploymentWriteLock, lockDeployableApp } from "./deployable-app-lock";

/**
 * 应用注册(openspec app-deploy-manifest + code-source-integration)。
 *
 * manifest 是部署参数唯一事实源:注册即解析校验(不可信输入),
 * 域名全实例唯一性预检(D5/暴露面治理),grants 校验在平台能力目录内,
 * 保存解析快照与规范化摘要(diff 基准)。env 四态的取值在部署时解析。
 */

export interface AppActor { id: string; type?: UserType; }

export interface RegisterAppInput {
    codeSourceId: string;
    /** 仓库定位(repo 全名或 URL,视代码源 kind 而定)。 */
    repoRef?: string;
    manifestYaml: string;
    /** 服务目录 scope 约定(平台分配,非自我声明)。 */
    serviceScope?: string;
    /** 4.1 签发的 Deploy Key(私有仓);公开仓/镜像为 null。 */
    deployKeyRef?: string | null;
    deployKeyPublic?: string | null;
}

const SCOPE_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;
const uniqueViolation = (error: any) => ["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT", "SQLITE_CONSTRAINT_UNIQUE"]
    .includes(error?.driverError?.code ?? error?.code);
class ConcurrentManagedSource extends Error {}

@Injectable()
export class AppRegistrationService {
    constructor(
        @InjectRepository(DeployableAppEntity)
        private readonly apps: Repository<DeployableAppEntity>,
        private readonly operationLogs: OperationLogService,
        @InjectRepository(CodeSourceEntity)
        private readonly sources: Repository<CodeSourceEntity>,
        private readonly integration: DeployIntegrationService,
        @Optional() private readonly managedRepositories?: ManagedRepositoriesService,
    ) {}

    async list() {
        const rows = await this.apps.find({ order: { createdAt: "ASC" } });
        return rows.map((r) => this.sanitize(r));
    }

    async get(appId: string): Promise<DeployableAppEntity> {
        const row = await this.apps.findOne({ where: { appId } });
        if (!row) throw new NotFoundException("APP_NOT_FOUND");
        return row;
    }

    async getByName(name: string): Promise<DeployableAppEntity | null> {
        return this.apps.findOne({ where: { name } });
    }

    /** 解析 manifest(稳定错误)+ grants 目录校验,注册与 UI 预检共用。 */
    parseAndValidate(manifestYaml: string): AppManifest {
        const result = parseAppManifest(manifestYaml);
        if (result.ok === false) {
            throw new BadRequestException({
                message: "MANIFEST_INVALID",
                code: "MANIFEST_INVALID",
                errors: result.errors,
                details: { issues: result.errors.map(issue => ({ field: safeManifestIssueField(issue.field), code: "INVALID_MANIFEST_FIELD" })) },
            });
        }
        return result.manifest;
    }

    /** 域名全实例唯一性预检(D5):跨应用跨环境不允许重复声明。 */
    async domainConflicts(manifest: AppManifest, excludeAppName?: string, apps = this.apps): Promise<string[]> {
        const seen = new Map<string, string>();
        const conflicts: string[] = [];
        for (const [env, domains] of Object.entries(manifest.domains)) {
            for (const domain of domains) {
                const owner = `${excludeAppName ?? "(new)"}/${env}`;
                const previous = seen.get(domain);
                if (previous && previous !== owner) conflicts.push(`${domain}(${previous} ↔ ${owner})`);
                seen.set(domain, owner);
            }
        }
        const rows = await apps.find();
        for (const row of rows) {
            if (row.name === excludeAppName) continue;
            const stored = JSON.parse(row.manifestJson) as AppManifest;
            for (const [env, domains] of Object.entries(stored.domains ?? {})) {
                for (const domain of domains ?? []) {
                    if (seen.has(domain)) conflicts.push(`${domain}(${seen.get(domain)} ↔ ${row.name}/${env})`);
                }
            }
        }
        return conflicts;
    }

    async previewFromRepository(actor: AppActor, repositoryId: string, branch: string) {
        const prepared = await this.prepareRepository(actor, repositoryId, branch);
        return { commitSha: prepared.commitSha, manifest: prepared.manifest, manifestYaml: prepared.manifestYaml,
            domainConflicts: await this.domainConflicts(prepared.manifest) };
    }

    async registerFromRepository(actor: AppActor, repositoryId: string, branch: string, expectedCommitSha: string) {
        const { manifest, current, address } = await this.prepareRepository(actor, repositoryId, branch, expectedCommitSha);
        const insert = () => serviceRegistrationTransaction(this.apps.manager, async manager => {
            await this.managedRepositories!.lockBinding(manager, actor, repositoryId, {
                connectionId: current.connection.id, namespaceId: current.remote.namespace.id,
            });
            const sources = manager.getRepository(CodeSourceEntity);
            let source = await sources.findOne({ managedRepositoryId: repositoryId });
            if (!source) {
                const preferredName = `repo-${repositoryId}`;
                const name = await sources.count({ name: preferredName }) ? `repo-${randomUUID()}` : preferredName;
                try {
                    source = await sources.save(sources.create({ name, kind: "managed-git", managedRepositoryId: repositoryId,
                        configJson: "{}", createdBy: actor.id }));
                } catch (error) {
                    if (uniqueViolation(error)) throw new ConcurrentManagedSource();
                    throw error;
                }
            }
            return this.insertApp(manager, actor, manifest, { codeSourceId: source.codeSourceId, repoRef: address,
                serviceScope: null, deployKeyRef: null, deployKeyPublic: null });
        });
        for (let attempt = 0; ; attempt++) {
            try { return this.recordRegistration(actor, await insert()); }
            catch (error) {
                if (!(error instanceof ConcurrentManagedSource)) throw error;
                if (attempt === 2) throw new ConflictException("MANAGED_SOURCE_WRITE_CONFLICT");
            }
        }
    }

    private async prepareRepository(actor: AppActor, repositoryId: string, branch: string, expectedCommitSha?: string) {
        if (!this.managedRepositories) throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
        const { current, manifestYaml, commitSha } = await this.managedRepositories.releaseManifest(actor, repositoryId, branch, expectedCommitSha);
        const manifest = this.parseAndValidate(manifestYaml);
        const address = this.managedAddress(manifest, current.remote.sshUrl);
        this.keepManagedBranch(manifest, branch, "REPO_BRANCH_MISMATCH");
        return { current, manifest, manifestYaml, commitSha, address };
    }

    async register(actor: AppActor, input: RegisterAppInput) {
        const manifest = this.parseAndValidate(input.manifestYaml);
        if (input.serviceScope !== undefined && input.serviceScope !== null && input.serviceScope !== "" && !SCOPE_RE.test(input.serviceScope)) {
            throw new BadRequestException("INVALID_SERVICE_SCOPE");
        }
        const row = await serviceRegistrationTransaction(this.apps.manager, async manager => {
            const source = await manager.getRepository(CodeSourceEntity).findOne({ where: { codeSourceId: input.codeSourceId }, ...deploymentWriteLock(manager) });
            if (!source) throw new NotFoundException("CODE_SOURCE_NOT_FOUND");
            if (source.managedRepositoryId) throw new BadRequestException("REPO_REGISTRATION_REQUIRED");
            const selection = this.checkManualReleaseSource(source, manifest);
            const declared = manifest.services[0].source;
            const repoRef = selection?.repoRef ?? input.repoRef ?? (declared.type === "image" ? declared.image : declared.url);
            return this.insertApp(manager, actor, manifest, { codeSourceId: input.codeSourceId, repoRef,
                serviceScope: input.serviceScope ?? null,
                deployKeyRef: selection ? selection.deployKeyRef : input.deployKeyRef ?? null,
                deployKeyPublic: selection ? selection.deployKeyPublic : input.deployKeyPublic ?? null });
        });
        return this.recordRegistration(actor, row);
    }

    private async assertDomains(manifest: AppManifest, apps: Repository<DeployableAppEntity>, skipName?: string) {
        const conflicts = await this.domainConflicts(manifest, skipName, apps);
        if (conflicts.length) throw new ConflictException({ message: "DOMAIN_CONFLICT", code: "DOMAIN_CONFLICT", conflicts });
    }

    private async insertApp(manager: EntityManager, actor: AppActor, manifest: AppManifest,
        fields: Pick<DeployableAppEntity, "codeSourceId" | "repoRef" | "serviceScope" | "deployKeyRef" | "deployKeyPublic">) {
        if (!fields.repoRef || fields.repoRef.length > 255) throw new BadRequestException("REPOSITORY_REQUIRED");
        const apps = manager.getRepository(DeployableAppEntity);
        if (await apps.findOne({ where: { name: manifest.name } })) throw new ConflictException("APP_NAME_TAKEN");
        await this.assertDomains(manifest, apps);
        const row = apps.create({
            ...fields, name: manifest.name,
            manifestJson: JSON.stringify(manifest),
            manifestDigest: digestManifest(manifest),
            envOverridesJson: null,
            createdBy: actor.id,
        });
        try { return await apps.save(row); }
        catch (error) {
            if (uniqueViolation(error)) throw new ConflictException("APP_NAME_TAKEN");
            throw error;
        }
    }

    private async recordRegistration(actor: AppActor, row: DeployableAppEntity) {
        await this.operationLogs.createLog({
            module: "deploy-app", action: "app-register",
            description: `DeployableApp ${row.name} registered`,
            userId: actor.id, afterData: { target: row.name, repoRef: row.repoRef }, status: "success",
        });
        return this.sanitize(row);
    }

    /** 更新 manifest 快照(仓内声明变化后同步;diff 与再审批由编排层处理)。 */
    async syncManifest(actor: AppActor, appId: string, manifestYaml: string) {
        const observed = await this.get(appId);
        const manifest = this.parseAndValidate(manifestYaml);
        if (manifest.name !== observed.name) throw new BadRequestException("MANIFEST_NAME_MISMATCH");
        const source = await this.sources.findOne({ where: { codeSourceId: observed.codeSourceId } });
        if (source?.managedRepositoryId) {
            if (!this.managedRepositories) throw new NotFoundException("MANAGED_REPOSITORY_NOT_FOUND");
            const { remote } = await this.managedRepositories.current(actor, source.managedRepositoryId);
            this.managedAddress(manifest, remote.sshUrl);
            const previous = (JSON.parse(observed.manifestJson) as AppManifest).services[0].source;
            if (previous.type === "git-deploykey" && previous.branch)
                this.keepManagedBranch(manifest, previous.branch, "REPO_BRANCH_CHANGE_UNSUPPORTED");
        } else if (source) this.checkManualReleaseSource(source, manifest);
        const row = await serviceRegistrationTransaction(this.apps.manager, async manager => {
            const current = await lockDeployableApp(manager, appId);
            if (current.manifestDigest !== observed.manifestDigest) throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
            const apps = manager.getRepository(DeployableAppEntity);
            await this.assertDomains(manifest, apps, current.name);
            current.manifestJson = JSON.stringify(manifest);
            current.manifestDigest = digestManifest(manifest);
            await apps.update(appId, { manifestJson: current.manifestJson, manifestDigest: current.manifestDigest });
            return current;
        });
        await this.operationLogs.createLog({
            module: "deploy-app", action: "app-sync-manifest",
            description: `DeployableApp ${row.name} manifest synced`,
            userId: actor.id, afterData: { target: row.name, digest: row.manifestDigest }, status: "success",
        });
        return this.sanitize(row);
    }

    private keepManagedBranch(manifest: AppManifest, branch: string, code: string) {
        const declared = manifest.services[0].source;
        if (declared.type !== "git-deploykey") throw new BadRequestException("RELEASE_SOURCE_MISMATCH");
        if (declared.branch && declared.branch !== branch) {
            throw new BadRequestException({ message: code, code, errors: [{ field: "services[0].source.branch", message: branch }] });
        }
        declared.branch = branch;
    }

    private managedAddress(manifest: AppManifest, sshUrl: string) {
        const address = releaseAddress("git-deploykey", sshUrl);
        const declared = manifest.services[0].source;
        if (declared.type !== "git-deploykey" || (declared.url && declared.url !== address))
            throw new BadRequestException("RELEASE_SOURCE_MISMATCH");
        if (address.length > 255) throw new BadRequestException("REPOSITORY_REQUIRED");
        return address;
    }

    private checkManualReleaseSource(source: CodeSourceEntity, manifest: AppManifest) {
        const declared = manifest.services[0].source;
        const config = JSON.parse(source.configJson);
        if (typeof config.releaseAddress !== "string") return null;
        const address = config.releaseAddress as string;
        if (source.kind === "image") {
            if (declared.type !== "image" || releaseImageRepository(releaseAddress("image", declared.image)) !== releaseImageRepository(address))
                throw new BadRequestException("RELEASE_SOURCE_MISMATCH");
        } else if (declared.type !== (source.kind === "git-deploykey" ? "git-deploykey" : "git")
            || (declared.url && declared.url !== address)) {
            throw new BadRequestException("RELEASE_SOURCE_MISMATCH");
        }
        return { repoRef: address, deployKeyRef: config.deployKeyRef ?? null, deployKeyPublic: config.deployKeyPublic ?? null };
    }

    async setEnvOverrides(actor: AppActor, appId: string, env: string, overrides: Record<string, string>) {
        const row = await this.get(appId);
        const manifest = JSON.parse(row.manifestJson) as AppManifest;
        // 只接受 kind=value 的键(秘密与引用不经此通道)。
        for (const key of Object.keys(overrides)) {
            const entry = manifest.env?.[key];
            if (!entry || entry.kind !== "value") throw new BadRequestException(`ENV_OVERRIDE_NOT_ALLOWED:${key}`);
        }
        const current = row.envOverridesJson ? JSON.parse(row.envOverridesJson) as Record<string, Record<string, string>> : {};
        current[env] = { ...(current[env] ?? {}), ...overrides };
        const updated = await this.apps.update(row.appId, { envOverridesJson: JSON.stringify(current) });
        if (updated.affected !== 1) throw new NotFoundException("APP_NOT_FOUND");
        await this.operationLogs.createLog({
            module: "deploy-app", action: "app-env-overrides",
            description: `DeployableApp ${row.name} env overrides (${env})`,
            userId: actor.id, afterData: { target: row.name, env, keys: Object.keys(overrides) }, status: "success",
        });
        return { updated: true };
    }

    async remove(actor: AppActor, appId: string) {
        const { name, removedDirectoryCount } = await serviceRegistrationTransaction(this.apps.manager, async manager => {
            const app = await lockDeployableApp(manager, appId);
            if (await manager.getRepository(DeploymentEntity).count({ appId, activeKey: Not(IsNull()) }))
                throw new ConflictException("DEPLOYMENT_APP_REMOVAL_IN_PROGRESS");
            const removedDirectoryCount = await this.integration.removeForApp(manager, app);
            const removed = await manager.getRepository(DeployableAppEntity).delete({ appId });
            if (removed.affected !== 1) throw new NotFoundException("APP_NOT_FOUND");
            return { name: app.name, removedDirectoryCount };
        });
        await this.operationLogs.createLog({
            module: "deploy-app", action: "app-remove",
            description: `DeployableApp ${name} removed`,
            userId: actor.id, afterData: { target: name, removedDirectoryCount }, status: "success",
        });
        return { removed: true, removedDirectoryCount };
    }

    sanitize(row: DeployableAppEntity) {
        return {
            appId: row.appId,
            name: row.name,
            codeSourceId: row.codeSourceId,
            repoRef: row.repoRef,
            manifest: JSON.parse(row.manifestJson),
            manifestDigest: row.manifestDigest,
            serviceScope: row.serviceScope,
            hasDeployKey: !!row.deployKeyRef,
            deployKeyPublic: row.deployKeyPublic,
            envOverrides: row.envOverridesJson ? JSON.parse(row.envOverridesJson) : null,
            createdAt: row.createdAt,
        };
    }
}

/** manifest 规范化摘要(sha256):diff 与再审批的比对基准。 */
export function digestManifest(manifest: AppManifest): string {
    return createHash("sha256").update(JSON.stringify(manifest)).digest("hex");
}
