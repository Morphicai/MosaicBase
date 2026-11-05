import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { randomBytes } from "crypto";
import { Repository } from "typeorm";
import { matches } from "@mosaic-base/permission";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { DeployTargetEntity } from "../entities/deploy-target.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { AppManifest, EnvEntry, ManifestService } from "../manifest/manifest";
import { DeployInput, DeploySourceType, FailureSummary, SupplierTargetConfig } from "../contract/supplier-contract";
import { DeployDriverRegistry } from "../contract/driver-registry";
import { DeploymentProjectionService } from "../projection/projection.service";
import { DeployIntegrationService } from "./integration-gate.service";
import { DeployTargetService } from "../targets/deploy-target.service";
import { DeployAlertSender } from "../health/deploy-health.service";
import { SecretsService } from "../../secrets/secrets.service";
import { PermService } from "../../perm/perm.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";

/**
 * 部署编排(设计 D8,openspec deployment-orchestration):MVP 仅手动触发。
 *
 * 流程:权限(`deploy:{env}:{app}`,通配匹配走 matches)→ 目标可用性 →
 * 挂起态确认(grant 减/volumes 删减)→ env 四态解析(secret/generate/value/ref)
 * → DeployInput(manifest 为事实源,域名只含已批准/登记集合)→
 * ensureApp + deploy → 状态投影 → 失败摘要(S18)→ 集成闸推进 + 目录回写。
 * 不编排回滚/预览;构建日志深链供应商。
 */

export interface DeployActor { id: string; }

export interface TriggerDeployInput {
    appId: string;
    envName: string;
    targetId: string;
    /** grant 减少拆线确认(D6)。 */
    confirmGrantsReduced?: boolean;
    /** volumes 删减强制确认(D6)。 */
    confirmVolumesRemoved?: boolean;
}

@Injectable()
export class DeploymentOrchestrationService {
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
        /** D9 告警触发器二:投影超时(与失联告警共用 SMTP 通道)。 */
        @Optional() @Inject("DEPLOY_ALERT_SENDER")
        private readonly alertSender?: DeployAlertSender,
    ) {}

    async triggerDeploy(actor: DeployActor, input: TriggerDeployInput) {
        const app = await this.apps.findOne({ where: { appId: input.appId } });
        if (!app) throw new NotFoundException("APP_NOT_FOUND");
        const manifest = JSON.parse(app.manifestJson) as AppManifest;

        // 部署权限码 deploy:{env}:{app}(通配匹配,不手写 includes)。
        await this.assertDeployPerm(actor, input.envName, app.name);

        const target = await this.targets.findOne({ where: { targetId: input.targetId } });
        if (!target) throw new NotFoundException("TARGET_NOT_FOUND");
        if (target.state !== "active") throw new BadRequestException("TARGET_DISABLED");
        if (!target.lastProbeOk) throw new BadRequestException("TARGET_UNREACHABLE");

        const gateRow = await this.gate.getOrCreate(app.appId, input.envName, actor.id);
        const plan = this.gate.planDelivery(gateRow, manifest);

        // 挂起态确认:grant 减 → 随部署拆线 + 显式确认;volumes 删减 → 强制确认。
        // 载荷形状:message/code = 稳定失败码(经全局过滤器透传给 BFF 的
        // failureCode 归一),同级清单字段随 data 透传供确认框展示。
        if (plan.grantsReduced.length > 0 && !input.confirmGrantsReduced) {
            throw new BadRequestException({ message: "CONFIRM_GRANTS_REDUCTION", code: "CONFIRM_GRANTS_REDUCTION", grants: plan.grantsReduced });
        }
        const volumesRemoved = this.removedVolumes(gateRow, manifest);
        if (volumesRemoved.length > 0 && !input.confirmVolumesRemoved) {
            throw new BadRequestException({ message: "CONFIRM_VOLUMES_REMOVAL", code: "CONFIRM_VOLUMES_REMOVAL", volumes: volumesRemoved });
        }

        const envs = await this.resolveEnvs(app, input.envName, manifest, actor.id);
        const service = manifest.services[0];
        const source = await this.buildSource(app, service, actor.id);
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

        const handle = await driver.ensureApp(targetConfig, deployInput);
        const { deploymentRef } = await driver.deploy(targetConfig, handle, deployInput);

        let deployment = await this.deployments.findOne({ where: { appId: app.appId, targetId: target.targetId, envName: input.envName } });
        if (!deployment) {
            deployment = this.deployments.create({ appId: app.appId, targetId: target.targetId, envName: input.envName });
        }
        deployment.supplierAppId = handle.supplierAppId;
        deployment.supplierDeploymentRef = deploymentRef;
        deployment.resolvedUrl = handle.url ?? plan.deliverDomains[0] ?? null;
        deployment.isDeploying = true;
        deployment.startedBy = actor.id;
        await this.deployments.save(deployment);

        // 状态投影(D3):超时转 unknown 不悬停 deploying,失联标 stale。
        const outcome = await this.projection.pollOnce(deployment, driver, targetConfig, {
            supplierAppId: handle.supplierAppId,
            url: deployment.resolvedUrl,
        });
        await this.emitProjectionAlert(outcome.alert, app.name, input.envName, target.name);

        let failureSummary: FailureSummary | null = null;
        if (outcome.record.state === "failed") {
            try {
                failureSummary = await driver.readFailureSummary(targetConfig, { supplierAppId: handle.supplierAppId, url: deployment.resolvedUrl }, deploymentRef);
            } catch {
                failureSummary = null;
            }
        }
        // 失败摘要落记录(S18 展示不随会话丢失);成功部署清空旧摘要。
        outcome.record.failureSummaryJson = failureSummary ? JSON.stringify(failureSummary) : null;
        await this.deployments.save(outcome.record);

        // 集成闸推进:diff 新增/变化 → 待审批;目录回写 fail-closed。
        const gateResult = await this.gate.afterDeploy(
            app, gateRow, manifest, app.manifestDigest, outcome.record.resolvedUrl, actor.id,
        );

        await this.operationLogs.createLog({
            module: "deploy-orchestration", action: "deploy-trigger",
            description: `Deploy ${app.name}/${input.envName} → ${target.name}`,
            userId: actor.id,
            afterData: {
                target: `${app.name}/${input.envName}`,
                deploymentRef,
                state: outcome.record.state,
                integration: gateResult.state,
            },
            status: outcome.record.state === "failed" ? "failed" : "success",
        });

        return {
            deployment: this.sanitize(outcome.record),
            fresh: outcome.fresh,
            alert: outcome.alert,
            failureSummary,
            integration: this.gate.view(await this.gate.find(app.appId, input.envName) ?? gateRow, manifest),
            effectiveGrants: gateResult.effectiveGrants,
        };
    }

    async history(appId?: string) {
        const rows = appId
            ? await this.deployments.find({ where: { appId }, order: { createdAt: "DESC" } })
            : await this.deployments.find({ order: { createdAt: "DESC" } });
        return rows.map((r) => this.sanitize(r));
    }

    /** 手动刷新一条投影(管理端「刷新状态」;轮询由健康巡检承担)。 */
    async refreshProjection(actor: DeployActor, deploymentId: string) {
        const deployment = await this.deployments.findOne({ where: { deploymentId } });
        if (!deployment) throw new NotFoundException("DEPLOYMENT_NOT_FOUND");
        const target = await this.targets.findOne({ where: { targetId: deployment.targetId } });
        if (!target) throw new NotFoundException("TARGET_NOT_FOUND");
        const driver = this.registry.get(target.driverKey);
        if (!driver || !deployment.supplierAppId) throw new BadRequestException("PROJECTION_UNAVAILABLE");
        const token = await this.secrets.resolve(target.credentialRef, "default", `deploy-refresh:${deploymentId}`);
        const targetConfig = this.targetService.targetConfig(target, token);
        const outcome = await this.projection.pollOnce(deployment, driver, targetConfig, {
            supplierAppId: deployment.supplierAppId,
            url: deployment.resolvedUrl,
        });
        await this.emitProjectionAlert(outcome.alert, `deployment:${deploymentId}`, deployment.envName, target.name);
        return { deployment: this.sanitize(outcome.record), fresh: outcome.fresh, alert: outcome.alert };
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

    private async buildSource(app: DeployableAppEntity, service: ManifestService, caller: string): Promise<DeploySourceType> {
        const src = service.source;
        if (src.type === "image") return { type: "image", image: src.image };
        const url = src.url ?? app.repoRef;
        const branch = src.branch ?? "main";
        if (app.deployKeyRef) {
            const privateKey = await this.secrets.resolve(app.deployKeyRef, "default", `deploy-key-use:${app.name}`);
            return { type: "git-deploykey", url, branch, publicKey: app.deployKeyPublic ?? "", privateKey };
        }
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
        const held = await this.permService.findUserPermissionCodes(actor.id, "admin" as never);
        if (!held.some((h) => matches(h, required))) throw new ForbiddenException("PERMISSION_DENIED");
    }

    /** D9:告警触发器仅失联与投影超时;投递失败不阻塞部署(响应已带 alert 码)。 */
    private async emitProjectionAlert(
        alert: "SUPPLIER_UNREACHABLE" | "PROJECTION_TIMEOUT" | null,
        appName: string, envName: string, targetName: string,
    ): Promise<void> {
        if (!alert || !this.alertSender) return;
        const label = alert === "PROJECTION_TIMEOUT" ? "投影超时" : "供应商失联";
        try {
            await this.alertSender.send({
                subject: `[Mosaic Deploy] ${label}:${appName}/${envName}`,
                text: `部署投影触发告警(${label}):应用 ${appName} 环境 ${envName} 目标 ${targetName}。\n`
                    + `投影已按规则降级(stale 保留最后已知状态 / 超时转 unknown),不误报 healthy。`,
            });
        } catch {
            // 投递失败:响应与健康总览可见 alert 码;不吞掉部署结果。
        }
    }

    sanitize(row: DeploymentEntity) {
        return {
            deploymentId: row.deploymentId,
            appId: row.appId,
            targetId: row.targetId,
            envName: row.envName,
            supplierAppId: row.supplierAppId,
            supplierDeploymentRef: row.supplierDeploymentRef,
            resolvedUrl: row.resolvedUrl,
            state: row.state,
            stateRaw: row.stateRaw,
            checkedAt: row.checkedAt,
            isStale: row.isStale,
            isDeploying: row.isDeploying,
            failureSummary: row.failureSummaryJson ? JSON.parse(row.failureSummaryJson) : null,
            startedBy: row.startedBy,
            createdAt: row.createdAt,
        };
    }
}

function generatedEnvRef(appName: string, key: string, prefix = "GEN"): string {
    return `deploy-env/${prefix}_${appName.replace(/-/g, "_").toUpperCase()}_${key}`;
}
