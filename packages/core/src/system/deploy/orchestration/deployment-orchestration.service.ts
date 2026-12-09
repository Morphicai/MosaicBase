import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, Optional } from "@nestjs/common";
import { Interval } from "@nestjs/schedule";
import { InjectRepository } from "@nestjs/typeorm";
import { createHash, randomBytes } from "crypto";
import { IsNull, Not, Repository } from "typeorm";
import { matches } from "@mosaic-base/permission";
import { UserType } from "../../../shared/enums/user.enum";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { DeployTargetEntity } from "../entities/deploy-target.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { AppManifest, EnvEntry, ManifestService } from "../manifest/manifest";
import { DeployInput, DeploySourceType, FailureSummary, SupplierTargetConfig } from "../contract/supplier-contract";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { DeploymentProjectionService, ProjectionAlert } from "../projection/projection.service";
import { DeployIntegrationService } from "./integration-gate.service";
import { DeployTargetService } from "../targets/deploy-target.service";
import { DeployHealthEvents } from "../health/deploy-health.events";
import { SecretsService } from "../../secrets/secrets.service";
import { PermService } from "../../perm/perm.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { DEPLOYMENT_IDENTITY_ENV, digestDeploymentIdentity } from "../../service-ops/manifest/deployment-identity";
import { RepositoryGrantsService } from "../repositories/repository-grants.service";
import { serviceRegistrationTransaction } from "../../service-ops/service-registration";
import { lockDeployableApp } from "../apps/deployable-app-lock";

/**
 * 部署编排(设计 D8,openspec deployment-orchestration):MVP 仅手动触发。
 *
 * 流程:权限(`deploy:{env}:{app}`,通配匹配走 matches)→ 目标可用性 →
 * 挂起态确认(grant 减/volumes 删减)→ env 四态解析(secret/generate/value/ref)
 * → DeployInput(manifest 为事实源,域名只含已批准/登记集合)→
 * ensureApp + deploy → 状态投影 → 失败摘要(S18)→ 集成闸推进 + 目录回写。
 * 不编排回滚/预览;构建日志深链供应商。
 */

export interface DeployActor { id: string; type?: UserType; }

export interface TriggerDeployInput {
    appId: string;
    envName: string;
    targetId: string;
    /** volumes 删减强制确认(D6)。 */
    confirmVolumesRemoved?: boolean;
    manifestDigest?: string;
    /** MCP-only durable recovery key. Admin/API calls leave both command fields null. */
    clientCommandId?: string;
    /** Return after submission; the existing poller owns the first projection. */
    deferProjection?: boolean;
}

export interface DeploymentHistoryFilter {
    appId?: string;
    envName?: string;
    targetId?: string;
    limit?: number;
}

@Injectable()
export class DeploymentOrchestrationService {
    private readonly logger = new Logger(DeploymentOrchestrationService.name);
    private readonly refreshing = new Map<string, Promise<Awaited<ReturnType<DeploymentOrchestrationService["pollAttempt"]>>>>();
    private sweepInProgress = false;
    constructor(
        @InjectRepository(DeployableAppEntity)
        private readonly apps: Repository<DeployableAppEntity>,
        @InjectRepository(DeployTargetEntity)
        private readonly targets: Repository<DeployTargetEntity>,
        @InjectRepository(DeploymentEntity)
        private readonly deployments: Repository<DeploymentEntity>,
        private readonly registry: DeployDriverRegistry,
        private readonly secrets: SecretsService,
        private readonly gate: DeployIntegrationService,
        private readonly projection: DeploymentProjectionService,
        private readonly targetService: DeployTargetService,
        private readonly permService: PermService,
        private readonly operationLogs: OperationLogService,
        @Optional() private readonly healthEvents?: DeployHealthEvents,
        @Optional() private readonly repositoryGrants?: RepositoryGrantsService,
    ) {}

    async triggerDeploy(actor: DeployActor, input: TriggerDeployInput) {
        const app = await this.apps.findOne({ where: { appId: input.appId } });
        if (!app) throw new NotFoundException("APP_NOT_FOUND");
        const manifest = JSON.parse(app.manifestJson) as AppManifest;

        // 部署权限码 deploy:{env}:{app}(通配匹配,不手写 includes)。
        await this.assertDeployPerm(actor, input.envName, app.name);
        const commandFingerprint = input.clientCommandId ? this.commandFingerprint(input) : null;
        if (input.clientCommandId && !input.manifestDigest) throw new BadRequestException("DEPLOYMENT_MANIFEST_DIGEST_REQUIRED");
        if (input.clientCommandId) {
            const existing = await this.deployments.findOne({ where: { startedBy: actor.id, clientCommandId: input.clientCommandId } });
            if (existing) {
                if (existing.commandFingerprint !== commandFingerprint) throw new ConflictException("DEPLOYMENT_COMMAND_REUSED");
                return this.deploymentResult(app, existing, input.envName);
            }
        }
        if (input.manifestDigest && input.manifestDigest !== app.manifestDigest)
            throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
        if (!Object.hasOwn(manifest.domains, input.envName))
            throw new BadRequestException("DEPLOY_ENV_NOT_DECLARED");

        const target = await this.targets.findOne({ where: { targetId: input.targetId } });
        if (!target) throw new NotFoundException("TARGET_NOT_FOUND");
        if (target.state !== "active") throw new BadRequestException("TARGET_DISABLED");
        if (!target.lastProbeOk) throw new BadRequestException("TARGET_UNREACHABLE");
        const previous = await this.deployments.findOne({
            where: { appId: app.appId, targetId: target.targetId, envName: input.envName, supplierAppId: Not(IsNull()) },
            order: { deploymentId: "DESC" },
        });
        if (target.driverKey === "coolify-api" && previous?.supplierAppId) {
            const previousService = previous.manifestSnapshotJson
                ? (JSON.parse(previous.manifestSnapshotJson) as AppManifest).services[0] : null;
            if ((previousService && supplierSetup(previousService, app.repoRef) !== supplierSetup(manifest.services[0], app.repoRef))
                || (!previousService && previous.manifestDigest && previous.manifestDigest !== app.manifestDigest))
                throw new ConflictException("DEPLOY_TARGET_CONFIGURATION_UNSUPPORTED");
        }

        const gateRow = await this.gate.getOrCreate(app.appId, input.envName, actor.id);
        const plan = this.gate.planDelivery(gateRow, manifest);

        const volumesRemoved = this.removedVolumes(gateRow, manifest);
        if (volumesRemoved.length > 0 && !input.confirmVolumesRemoved) {
            throw new BadRequestException({ message: "CONFIRM_VOLUMES_REMOVAL", code: "CONFIRM_VOLUMES_REMOVAL", volumes: volumesRemoved });
        }

        const envs = await this.resolveEnvs(app, input.envName, manifest, actor.id);
        const runtimeIdentity = randomBytes(32).toString("hex");
        envs[DEPLOYMENT_IDENTITY_ENV] = runtimeIdentity;
        const service = manifest.services[0];
        const source = await this.buildSource(app, service, actor.id, target.targetId);
        const deployInput: DeployInput = {
            appName: app.name,
            envName: input.envName,
            source,
            build: service.build,
            port: service.port,
            healthCheckPath: service.healthCheck,
            envs,
            domains: plan.deliverDomains,
            volumes: service.volumes,
        };

        const driver = this.registry.get(target.driverKey);
        if (!driver) throw new BadRequestException("UNKNOWN_DRIVER");
        const token = await this.secrets.resolve(target.credentialRef, "default", `deploy:${app.name}:${input.envName}`);
        const targetConfig = this.targetService.targetConfig(target, token);

        const deployment = this.deployments.create({
            appId: app.appId, targetId: target.targetId, envName: input.envName,
            activeKey: `${app.appId}:${input.envName}`, attemptPhase: "submitting",
            manifestDigest: app.manifestDigest, manifestSnapshotJson: app.manifestJson,
            runtimeIdentityDigest: digestDeploymentIdentity(runtimeIdentity),
            managedRepoKeyId: source.type === "git-deploykey" ? source.managedKeyId ?? null : null,
            isDeploying: true, startedBy: actor.id,
            clientCommandId: input.clientCommandId ?? null, commandFingerprint,
        });
        try {
            await serviceRegistrationTransaction(this.deployments.manager, async manager => {
                const current = await lockDeployableApp(manager, app.appId);
                if (current.manifestDigest !== app.manifestDigest)
                    throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
                await manager.getRepository(DeploymentEntity).save(deployment);
            });
        } catch (error) {
            if (input.clientCommandId) {
                const existing = await this.deployments.findOne({ where: { startedBy: actor.id, clientCommandId: input.clientCommandId } });
                if (existing) {
                    if (existing.commandFingerprint !== commandFingerprint) throw new ConflictException("DEPLOYMENT_COMMAND_REUSED");
                    return this.deploymentResult(app, existing, input.envName);
                }
            }
            if (await this.deployments.findOne({ where: { activeKey: deployment.activeKey! } }))
                throw new ConflictException("DEPLOYMENT_IN_PROGRESS");
            throw error;
        }
        try {
            const knownHandle = previous?.supplierAppId ? { supplierAppId: previous.supplierAppId, url: previous.resolvedUrl } : undefined;
            const handle = await driver.ensureApp(targetConfig, deployInput, knownHandle);
            deployment.supplierAppId = handle.supplierAppId;
            deployment.resolvedUrl = handle.url ?? plan.deliverDomains[0] ?? null;
            const { deploymentRef } = await driver.deploy(targetConfig, handle, deployInput);
            deployment.supplierDeploymentRef = deploymentRef;
            deployment.attemptPhase = "queued";
        } catch {
            // The provider may have accepted the action before the response was lost. Do not retry it.
            deployment.attemptPhase = "unknown";
            deployment.activeKey = null;
            deployment.isDeploying = false;
        }
        await this.deployments.save(deployment);
        const outcome = input.deferProjection
            ? { deployment: this.sanitize(deployment), fresh: false, alert: null }
            : await this.refreshProjection(actor, deployment.deploymentId);
        const integration = await this.gate.find(app.appId, input.envName) ?? gateRow;
        const integrationView = this.gate.view(integration, manifest);

        await this.operationLogs.createLog({
            module: "deploy-orchestration", action: "deploy-trigger",
            description: `Deploy ${app.name}/${input.envName} → ${target.name}`,
            userId: actor.id,
            afterData: {
                target: `${app.name}/${input.envName}`,
                deploymentRef: deployment.supplierDeploymentRef,
                state: outcome.deployment.attemptPhase,
                integration: integrationView.state,
            },
            status: ["failed", "unknown"].includes(outcome.deployment.attemptPhase) ? "failed" : "success",
        });

        return {
            ...outcome,
            failureSummary: outcome.deployment.failureSummary as FailureSummary | null,
            integration: integrationView,
        };
    }

    private async deploymentResult(app: DeployableAppEntity, deployment: DeploymentEntity, envName: string) {
        const integration = await this.gate.find(app.appId, envName);
        const manifest = JSON.parse(app.manifestJson) as AppManifest;
        const sanitized = this.sanitize(deployment);
        return {
            deployment: sanitized,
            fresh: !deployment.isStale && deployment.checkedAt != null,
            alert: null,
            failureSummary: sanitized.failureSummary as FailureSummary | null,
            integration: integration ? this.gate.view(integration, manifest) : null,
        };
    }

    private commandFingerprint(input: TriggerDeployInput): string {
        return createHash("sha256").update(JSON.stringify({
            appId: input.appId,
            envName: input.envName,
            targetId: input.targetId,
            manifestDigest: input.manifestDigest,
            confirmVolumesRemoved: input.confirmVolumesRemoved === true,
        })).digest("hex");
    }

    async history(appId?: string) {
        const rows = appId
            ? await this.deployments.find({ where: { appId }, order: { deploymentId: "DESC" } })
            : await this.deployments.find({ order: { deploymentId: "DESC" } });
        return rows.map((r) => this.sanitize(r));
    }

    async historyForMcp(filter: DeploymentHistoryFilter) {
        const where: Record<string, string> = {};
        if (filter.appId !== undefined) where.appId = filter.appId;
        if (filter.envName !== undefined) where.envName = filter.envName;
        if (filter.targetId !== undefined) where.targetId = filter.targetId;
        const rows = await this.deployments.find({ where, order: { deploymentId: "DESC" }, take: filter.limit ?? 20 });
        return rows.map(row => this.sanitize(row));
    }

    async getForMcp(actor: DeployActor, selector: { deploymentId?: string; commandId?: string }) {
        const where: any = selector.commandId
            ? { clientCommandId: selector.commandId, startedBy: actor.id }
            : { deploymentId: selector.deploymentId };
        const row = await this.deployments.findOne({ where });
        if (!row) throw new NotFoundException("DEPLOYMENT_NOT_FOUND");
        return this.sanitize(row);
    }

    async applicationStatusForMcp(filter: { appId: string; envName?: string; targetId?: string }) {
        const application = await this.apps.findOne({ where: { appId: filter.appId } });
        if (!application) throw new NotFoundException("APP_NOT_FOUND");
        const where: Record<string, string> = { appId: application.appId };
        if (filter.envName !== undefined) where.envName = filter.envName;
        if (filter.targetId !== undefined) where.targetId = filter.targetId;
        const rows = await this.deployments.find({ where, order: { deploymentId: "DESC" } });
        const integrations = await this.gate.listForApp(application.appId);
        const manifest = JSON.parse(application.manifestJson) as AppManifest;
        // Integration is environment-scoped, but attempts are target-scoped. Never invent
        // an empty-target group for an environment that has no matching deployment attempt.
        const keys = new Set<string>(rows.map(row => `${row.envName}\n${row.targetId}`));
        const environments = [...keys].map(key => {
            const [envName, targetId] = key.split("\n");
            const attempts = rows.filter(row => row.envName === envName && (!targetId || String(row.targetId) === targetId));
            const integration = integrations.find(row => row.envName === envName);
            return {
                envName, targetId,
                latestAttempt: attempts[0] ? this.sanitize(attempts[0]) : null,
                latestHealthy: attempts.find(row => row.attemptPhase === "healthy") ? this.sanitize(attempts.find(row => row.attemptPhase === "healthy")!) : null,
                integration: integration ? this.gate.view(integration, manifest) : null,
            };
        });
        return { application, environments };
    }

    refreshProjection(_actor: DeployActor, deploymentId: string) {
        const key = String(deploymentId);
        const existing = this.refreshing.get(key);
        if (existing) return existing;
        const running = this.pollAttempt(deploymentId).finally(() => this.refreshing.delete(key));
        this.refreshing.set(key, running);
        return running;
    }

    /** Recheck runtime health without modifying the result or approval of a settled release. */
    async refreshSettledRuntime(deployment: DeploymentEntity, target: DeployTargetEntity): Promise<boolean> {
        const driver = this.registry.get(target.driverKey);
        if (!driver || !deployment.supplierAppId) return false;
        const token = await this.secrets.resolve(target.credentialRef, "default", `deploy-health:${target.name}`);
        const wasUnknown = deployment.state === "unknown";
        const outcome = await this.projection.pollOnce(deployment, driver, this.targetService.targetConfig(target, token), {
            supplierAppId: deployment.supplierAppId,
            url: deployment.resolvedUrl,
        });
        if (outcome.alert === "PROJECTION_TIMEOUT" && !wasUnknown) {
            this.publishProjectionTimeout(deployment);
        }
        return outcome.fresh;
    }

    @Interval(10_000)
    async pollActiveDeployments() {
        if (this.sweepInProgress) return;
        this.sweepInProgress = true;
        try {
            const rows = await this.deployments.find({ where: { activeKey: Not(IsNull()) }, order: { checkedAt: "ASC", deploymentId: "ASC" }, take: 20 });
            await Promise.allSettled(rows.map(row => this.refreshProjection({ id: row.startedBy ?? "system" }, row.deploymentId)));
        } catch {
            this.logger.warn("Could not poll active deployments");
        } finally {
            this.sweepInProgress = false;
        }
    }

    private async pollAttempt(deploymentId: string): Promise<{ deployment: ReturnType<DeploymentOrchestrationService["sanitize"]>; fresh: boolean; alert: ProjectionAlert | null }> {
        const deployment = await this.deployments.createQueryBuilder("d").addSelect("d.runtimeIdentityDigest")
            .where("d.deploymentId = :deploymentId", { deploymentId }).getOne();
        if (!deployment) throw new NotFoundException("DEPLOYMENT_NOT_FOUND");
        const expired = Date.now() - deployment.createdAt.getTime() > 20 * 60_000;
        const timeoutAlreadyReported = deployment.attemptPhase === "unknown" && !deployment.isDeploying;
        if (deployment.attemptPhase !== "legacy" && !deployment.activeKey)
            return { deployment: this.sanitize(deployment), fresh: !deployment.isStale && deployment.checkedAt != null, alert: null };
        if (!deployment.supplierDeploymentRef && deployment.attemptPhase !== "legacy") {
            if (expired) {
                deployment.attemptPhase = "unknown";
                deployment.activeKey = null;
                deployment.isDeploying = false;
                await this.deployments.save(deployment);
            }
            return { deployment: this.sanitize(deployment), fresh: false, alert: null };
        }
        const target = await this.targets.findOne({ where: { targetId: deployment.targetId } });
        if (!target) throw new NotFoundException("TARGET_NOT_FOUND");
        const driver = this.registry.get(target.driverKey);
        if (!driver || !deployment.supplierAppId) throw new BadRequestException("PROJECTION_UNAVAILABLE");
        const token = await this.secrets.resolve(target.credentialRef, "default", `deploy-refresh:${deploymentId}`);
        const targetConfig = this.targetService.targetConfig(target, token);
        const handle = {
            supplierAppId: deployment.supplierAppId,
            url: deployment.resolvedUrl,
        };
        if (deployment.attemptPhase === "legacy") {
            const wasUnknown = deployment.state === "unknown";
            const outcome = await this.projection.pollOnce(deployment, driver, targetConfig, handle);
            if (outcome.alert === "PROJECTION_TIMEOUT" && !wasUnknown) this.publishProjectionTimeout(deployment);
            return { deployment: this.sanitize(outcome.record), fresh: outcome.fresh, alert: outcome.alert };
        }
        const deploymentRef = deployment.supplierDeploymentRef!;
        let firstError: ProjectionAlert | null = null;
        let fresh = false;
        try {
            const report = await driver.readDeployment(targetConfig, handle, deploymentRef);
            fresh = report.state !== "unknown";
            deployment.isStale = !fresh;
            deployment.checkedAt = new Date();
            deployment.sourceRevision = report.sourceRevision ?? deployment.sourceRevision;
            deployment.supplierConsoleUrl = report.consoleUrl ?? deployment.supplierConsoleUrl;
            deployment.attemptPhase = report.state === "succeeded" ? "verifying" : report.state;
            if (report.state === "failed") {
                deployment.state = "failed";
                try {
                    const summary = await driver.readFailureSummary(targetConfig, handle, deploymentRef);
                    if (summary) deployment.failureSummaryJson = JSON.stringify(summary);
                } catch { /* Keep the failure result even if the provider cannot disclose build logs. */ }
            } else if (report.state === "succeeded") {
                if (deployment.managedRepoKeyId && report.sourceRevision)
                    await this.repositoryGrants?.confirmSuccessfulBuild(deployment.managedRepoKeyId, deployment.targetId);
                const outcome = await this.projection.pollOnce(deployment, driver, targetConfig, handle);
                fresh = outcome.fresh;
                firstError = outcome.alert;
                deployment.isDeploying = true;
                if (fresh && deployment.state === "healthy") {
                    deployment.resolvedUrl = await driver.readUrl(targetConfig, handle);
                    const app = await this.apps.findOne({ where: { appId: deployment.appId } });
                    if (app && deployment.manifestSnapshotJson && deployment.manifestDigest) {
                        const actor = deployment.startedBy ?? "system";
                        const gate = await this.gate.getOrCreate(app.appId, deployment.envName, actor);
                        try {
                            await this.gate.afterDeploy(app, gate, JSON.parse(deployment.manifestSnapshotJson), deployment.manifestDigest,
                                deployment.resolvedUrl, actor, deployment.deploymentId, deployment.runtimeIdentityDigest);
                            deployment.attemptPhase = "healthy";
                        } catch {
                            this.logger.warn(`Could not update integration for deployment ${deploymentId}; will retry`);
                        }
                    }
                }
            }
        } catch {
            // Keep the pending slot when a read/write temporarily fails. Never infer success.
            if (!deployment.isStale) firstError = "SUPPLIER_UNREACHABLE";
            deployment.isStale = true;
            fresh = false;
        }
        const terminal = ["healthy", "failed", "cancelled"].includes(deployment.attemptPhase);
        if (terminal) {
            deployment.activeKey = null;
            deployment.isDeploying = false;
        } else if (expired) {
            if (!timeoutAlreadyReported) firstError = "PROJECTION_TIMEOUT";
            deployment.attemptPhase = "unknown";
            deployment.state = "unknown";
            deployment.stateRaw = null;
            fresh = false;
            deployment.isDeploying = false;
            // A known supplier ref can still finish. Track it and preserve its exclusive slot.
        }
        await this.deployments.save(deployment);
        if (firstError === "PROJECTION_TIMEOUT") this.publishProjectionTimeout(deployment);
        return { deployment: this.sanitize(deployment), fresh, alert: firstError };
    }

    // ── env 四态解析 ─────────────────────────────────────────────

    private async resolveEnvs(app: DeployableAppEntity, envName: string, manifest: AppManifest, caller: string): Promise<Record<string, string>> {
        const overrides = app.envOverridesJson ? JSON.parse(app.envOverridesJson) as Record<string, Record<string, string>> : {};
        const envs: Record<string, string> = {};
        for (const [key, entry] of Object.entries(manifest.env ?? {})) {
            const resolved = await this.resolveEnvEntry(app, envName, key, entry, overrides[envName]?.[key], caller);
            if (resolved !== null) envs[key] = resolved;
        }
        return envs;
    }

    private async resolveEnvEntry(
        app: DeployableAppEntity, envName: string, key: string, entry: EnvEntry, override: string | undefined, caller: string,
    ): Promise<string | null> {
        switch (entry.kind) {
            case "value": {
                const value = override ?? entry.default;
                if (value === undefined) {
                    if (entry.required) throw new BadRequestException(`ENV_VALUE_MISSING:${key}`);
                    return null;
                }
                return value;
            }
            case "generate": {
                // 部署时自动生成;一次生成、后续部署复用(不无端轮换)。
                const ref = generatedEnvRef(app.name, key);
                try {
                    return await this.secrets.resolve(ref, envName, caller);
                } catch {
                    const generated = randomBytes(24).toString("hex");
                    await this.secrets.writeInternal(ref, envName, generated, `deploy-generate:${app.name}:${key}`);
                    return generated;
                }
            }
            case "secret": {
                const ref = generatedEnvRef(app.name, key, "SEC");
                try {
                    return await this.secrets.resolve(ref, envName, caller);
                } catch {
                    if (entry.required !== false) throw new BadRequestException(`SECRET_VALUE_MISSING:${key}`);
                    return null;
                }
            }
            case "ref": {
                // 按需注入:只解析被引用键(SPI,不分发同组其它键)。
                return this.secrets.resolve(entry.name ?? "", envName, caller);
            }
            default:
                throw new BadRequestException(`ENV_KIND_UNKNOWN:${key}`);
        }
    }

    /** secret 态的平台侧填值入口(write-only,按环境)。 */
    async setSecretEnvValue(actor: DeployActor, appId: string, envName: string, key: string, value: string) {
        const app = await this.apps.findOne({ where: { appId } });
        if (!app) throw new NotFoundException("APP_NOT_FOUND");
        const manifest = JSON.parse(app.manifestJson) as AppManifest;
        const entry = manifest.env?.[key];
        if (!entry || entry.kind !== "secret") throw new BadRequestException(`ENV_NOT_SECRET_KIND:${key}`);
        await this.secrets.writeInternal(generatedEnvRef(app.name, key, "SEC"), envName, value, `deploy-secret-fill:${app.name}:${key}`);
        await this.operationLogs.createLog({
            module: "deploy-orchestration", action: "deploy-secret-fill",
            description: `Secret env ${key} filled for ${app.name}/${envName}`,
            userId: actor.id, afterData: { target: `${app.name}/${key}`, env: envName }, status: "success",
        });
        return { filled: true };
    }

    // ── source 构造(D4 统一 Deploy Key 通道)─────────────────────

    private async buildSource(app: DeployableAppEntity, service: ManifestService, caller: string, targetId: string): Promise<DeploySourceType> {
        const src = service.source;
        const managed = await this.repositoryGrants?.resolveReleaseSource(app.codeSourceId, targetId, src, caller);
        if (managed) return managed;
        if (src.type === "image") return { type: "image", image: src.image };
        const url = src.url ?? app.repoRef;
        const branch = src.branch ?? "main";
        if (app.deployKeyRef) {
            const privateKey = await this.secrets.resolve(app.deployKeyRef, "default", `deploy-key-use:${app.name}`);
            return { type: "git-deploykey", url, branch, publicKey: app.deployKeyPublic ?? "", privateKey };
        }
        if (src.type === "git-deploykey") throw new BadRequestException("RELEASE_DEPLOY_KEY_REQUIRED");
        return { type: "git", url, branch };
    }

    // ── 挂起态辅助 ──────────────────────────────────────────────

    private removedVolumes(gateRow: { deployedManifestJson: string | null }, manifest: AppManifest): string[] {
        if (!gateRow.deployedManifestJson) return [];
        const previous = JSON.parse(gateRow.deployedManifestJson) as AppManifest;
        const previousNames = (previous.services?.[0]?.volumes ?? []).map((v) => v.name);
        const currentNames = (manifest.services?.[0]?.volumes ?? []).map((v) => v.name);
        return previousNames.filter((n) => !currentNames.includes(n));
    }

    private async assertDeployPerm(actor: DeployActor, envName: string, appName: string): Promise<void> {
        const required = `deploy:${envName}:${appName}`;
        const held = await this.permService.findUserPermissionCodes(actor.id, actor.type ?? UserType.ORDINARY_USER);
        if (!held.some((h) => matches(h, required))) throw new ForbiddenException("PERMISSION_DENIED");
    }

    private publishProjectionTimeout(deployment: DeploymentEntity): void {
        this.healthEvents?.publish({
            type: "deployment.projection-timeout",
            deploymentId: String(deployment.deploymentId),
            targetId: String(deployment.targetId),
            observedAt: new Date().toISOString(),
        });
    }

    sanitize(row: DeploymentEntity) {
        return {
            deploymentId: row.deploymentId,
            appId: row.appId,
            targetId: row.targetId,
            envName: row.envName,
            supplierAppId: row.supplierAppId,
            supplierDeploymentRef: row.supplierDeploymentRef,
            attemptPhase: row.attemptPhase,
            isPending: row.activeKey != null,
            sourceRevision: row.sourceRevision,
            manifestDigest: row.manifestDigest,
            supplierConsoleUrl: row.supplierConsoleUrl,
            resolvedUrl: row.resolvedUrl,
            state: row.state,
            stateRaw: row.stateRaw,
            checkedAt: row.checkedAt,
            isStale: row.isStale,
            isDeploying: row.isDeploying,
            failureSummary: row.failureSummaryJson ? JSON.parse(row.failureSummaryJson) : null,
            startedBy: row.startedBy,
            clientCommandId: row.clientCommandId,
            createdAt: row.createdAt,
        };
    }
}

function generatedEnvRef(appName: string, key: string, prefix = "GEN"): string {
    return `deploy-env/${prefix}_${appName.replace(/-/g, "_").toUpperCase()}_${key}`;
}

// Coolify applies these fields on creation only. Compare the values actually sent to it.
function supplierSetup(service: ManifestService, repoRef: string): string {
    const src = service.source;
    return JSON.stringify([
        src.type,
        ...(src.type === "image" ? [src.image] : [src.url ?? repoRef, src.branch ?? "main"]),
        service.build.pack,
        service.port ?? 80,
        service.healthCheck ?? null,
    ]);
}
