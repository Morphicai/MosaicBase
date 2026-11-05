import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash } from "crypto";
import { Repository } from "typeorm";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { AppManifest, parseAppManifest } from "../manifest/manifest";
import { GRANT_CODES } from "../../service-ops/service-trust.constants";
import { OperationLogService } from "../../../shared/services/operation-log.service";

/**
 * 应用注册(openspec app-deploy-manifest + code-source-integration)。
 *
 * manifest 是部署参数唯一事实源:注册即解析校验(不可信输入),
 * 域名全实例唯一性预检(D5/暴露面治理),grants 校验在平台能力目录内,
 * 保存解析快照与规范化摘要(diff 基准)。env 四态的取值在部署时解析。
 */

export interface AppActor { id: string; }

export interface RegisterAppInput {
    codeSourceId: string;
    /** 仓库定位(repo 全名或 URL,视代码源 kind 而定)。 */
    repoRef: string;
    manifestYaml: string;
    /** 服务目录 scope 约定(平台分配,非自我声明)。 */
    serviceScope?: string;
    /** 4.1 签发的 Deploy Key(私有仓);公开仓/镜像为 null。 */
    deployKeyRef?: string | null;
    deployKeyPublic?: string | null;
}

const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SCOPE_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

@Injectable()
export class AppRegistrationService {
    constructor(
        @InjectRepository(DeployableAppEntity)
        private readonly apps: Repository<DeployableAppEntity>,
        private readonly operationLogs: OperationLogService,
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
            throw new BadRequestException({ message: "MANIFEST_INVALID", code: "MANIFEST_INVALID", errors: result.errors });
        }
        for (const grant of result.manifest.grants) {
            if (!(GRANT_CODES as readonly string[]).includes(grant.code)) {
                throw new BadRequestException({ message: "UNKNOWN_GRANT_CODE", code: "UNKNOWN_GRANT_CODE", errors: [{ field: `grants:${grant.code}`, message: `不在平台能力目录:${grant.code}` }] });
            }
        }
        return result.manifest;
    }

    /** 域名全实例唯一性预检(D5):跨应用跨环境不允许重复声明。 */
    async domainConflicts(manifest: AppManifest, excludeAppName?: string): Promise<string[]> {
        const seen = new Map<string, string>();
        for (const [env, domains] of Object.entries(manifest.domains)) {
            for (const domain of domains) seen.set(domain, `${excludeAppName ?? "(new)"}/${env}`);
        }
        const conflicts: string[] = [];
        const rows = await this.apps.find();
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

    async register(actor: AppActor, input: RegisterAppInput) {
        const manifest = this.parseAndValidate(input.manifestYaml);
        if (await this.apps.findOne({ where: { name: manifest.name } })) throw new ConflictException("APP_NAME_TAKEN");
        if (input.serviceScope !== undefined && input.serviceScope !== null && input.serviceScope !== "" && !SCOPE_RE.test(input.serviceScope)) {
            throw new BadRequestException("INVALID_SERVICE_SCOPE");
        }
        const conflicts = await this.domainConflicts(manifest);
        if (conflicts.length > 0) {
            throw new ConflictException({ message: "DOMAIN_CONFLICT", code: "DOMAIN_CONFLICT", conflicts });
        }

        const row = await this.apps.save(this.apps.create({
            name: manifest.name,
            codeSourceId: input.codeSourceId,
            repoRef: input.repoRef,
            manifestJson: JSON.stringify(manifest),
            manifestDigest: digestManifest(manifest),
            serviceScope: input.serviceScope ?? null,
            deployKeyRef: input.deployKeyRef ?? null,
            deployKeyPublic: input.deployKeyPublic ?? null,
            envOverridesJson: null,
            createdBy: actor.id,
        }));
        await this.operationLogs.createLog({
            module: "deploy-app", action: "app-register",
            description: `DeployableApp ${row.name} registered`,
            userId: actor.id, afterData: { target: row.name, repoRef: row.repoRef }, status: "success",
        });
        return this.sanitize(row);
    }

    /** 更新 manifest 快照(仓内声明变化后同步;diff 与再审批由编排层处理)。 */
    async syncManifest(actor: AppActor, appId: string, manifestYaml: string) {
        const row = await this.get(appId);
        const manifest = this.parseAndValidate(manifestYaml);
        if (manifest.name !== row.name) throw new BadRequestException("MANIFEST_NAME_MISMATCH");
        const conflicts = await this.domainConflicts(manifest, row.name);
        if (conflicts.length > 0) throw new ConflictException({ message: "DOMAIN_CONFLICT", code: "DOMAIN_CONFLICT", conflicts });
        row.manifestJson = JSON.stringify(manifest);
        row.manifestDigest = digestManifest(manifest);
        await this.apps.save(row);
        await this.operationLogs.createLog({
            module: "deploy-app", action: "app-sync-manifest",
            description: `DeployableApp ${row.name} manifest synced`,
            userId: actor.id, afterData: { target: row.name, digest: row.manifestDigest }, status: "success",
        });
        return this.sanitize(row);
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
        row.envOverridesJson = JSON.stringify(current);
        await this.apps.save(row);
        await this.operationLogs.createLog({
            module: "deploy-app", action: "app-env-overrides",
            description: `DeployableApp ${row.name} env overrides (${env})`,
            userId: actor.id, afterData: { target: row.name, env, keys: Object.keys(overrides) }, status: "success",
        });
        return { updated: true };
    }

    async remove(actor: AppActor, appId: string) {
        const row = await this.get(appId);
        await this.apps.delete({ appId: row.appId });
        await this.operationLogs.createLog({
            module: "deploy-app", action: "app-remove",
            description: `DeployableApp ${row.name} removed`,
            userId: actor.id, afterData: { target: row.name }, status: "success",
        });
        return { removed: true };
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
