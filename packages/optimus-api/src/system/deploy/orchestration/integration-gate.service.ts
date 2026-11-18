import { ConflictException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import { DeployIntegrationEntity } from "../entities/deploy-integration.entity";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { AppManifest } from "../manifest/manifest";
import { ServiceRegistryService } from "../../service-ops/service-registry.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { databaseTransaction } from "../../../shared/database/transaction";

/**
 * 集成闸(openspec deployment-orchestration,设计 D6):
 *
 * fail-closed,粒度 = 应用 × 环境;批准即持久。再审批只由声明 diff 的
 * 新增/变化触发(grants/domains);减少随部署拆线(编排层显式确认)。
 * 挂起态:新增部分未批不生效、已批保持(effective = approved ∩ declared)。
 * 目录回写:批准后 enabled=true 并携带生效 grants;未批准时 fail-closed
 * (enabled=false / grants=[]),平台能力不可用——域名暴露面不由此闸控制
 * (部署即暴露,D5/D13)。
 */

export interface GateActor { id: string; }

/** 裸主机名 → 目录 URL 形态(已带 http(s) scheme 的原样透传)。 */
function toCatalogUrl(raw: string | null): string | null {
    if (!raw) return raw;
    return /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
}

export interface DeliveryPlan {
    /** 下发供应商的域名:首部署 = 登记声明;之后 = 仅已批准集合(新增变更不下发)。 */
    deliverDomains: string[];
    /** 新增待批域名(不下发)。 */
    pendingDomains: string[];
    /** 声明新增的 grant(未批不生效)。 */
    grantsAdded: string[];
    /** 声明删减的 grant(随部署拆线,编排层负责确认)。 */
    grantsReduced: string[];
    /** 当前生效 grants(= 已批 ∩ 已声明)。 */
    effectiveGrants: string[];
}

@Injectable()
export class DeployIntegrationService {
    constructor(
        @InjectRepository(DeployIntegrationEntity)
        private readonly integrations: Repository<DeployIntegrationEntity>,
        private readonly services: ServiceRegistryService,
        private readonly operationLogs: OperationLogService,
    ) {}

    async getOrCreate(appId: string, envName: string, createdBy?: string): Promise<DeployIntegrationEntity> {
        const existing = await this.integrations.findOne({ where: { appId, envName } });
        if (existing) return existing;
        try {
            return await this.integrations.save(this.integrations.create({
                appId, envName, state: "pending",
                grantsApproved: "[]", domainsApproved: "{}",
                createdBy: createdBy ?? null,
            }));
        } catch (error) {
            const row = await this.find(appId, envName);
            if (row) return row;
            throw error;
        }
    }

    async find(appId: string, envName: string): Promise<DeployIntegrationEntity | null> {
        return this.integrations.findOne({ where: { appId, envName } });
    }

    async listForApp(appId: string): Promise<DeployIntegrationEntity[]> {
        return this.integrations.find({ where: { appId }, order: { envName: "ASC" } });
    }

    /**
     * 部署前的交付计划:决定哪些域名下发、哪些 grant 生效/待批/拆线。
     * 无任何 diff 时交付已批准集合且不进待审批(spec「无 diff 不过闸」)。
     */
    planDelivery(row: DeployIntegrationEntity, manifest: AppManifest): DeliveryPlan {
        const declaredGrants = (manifest.grants ?? []).map((g) => g.code);
        const approvedGrants = this.parseGrants(row);
        const approvedDomains = this.parseDomains(row)[row.envName] ?? [];

        const grantsAdded = declaredGrants.filter((c) => !approvedGrants.includes(c));
        const grantsReduced = approvedGrants.filter((c) => !declaredGrants.includes(c));
        const effectiveGrants = approvedGrants.filter((c) => declaredGrants.includes(c));

        const declaredDomains = this.domainsForEnv(row, manifest);
        // 首次部署:登记声明即下发(部署即暴露),域名基线记为已批准集合。
        // 之后:仅已批准集合下发(新增变更不下发,待审批);声明删减立即
        // 解绑(缩小暴露面无需确认)。
        if (row.deployedDigest === null) {
            return { deliverDomains: declaredDomains, pendingDomains: [], grantsAdded, grantsReduced, effectiveGrants };
        }
        const pendingDomains = declaredDomains.filter((d) => !approvedDomains.includes(d));
        const deliverDomains = approvedDomains.filter((d) => declaredDomains.includes(d));
        return { deliverDomains, pendingDomains, grantsAdded, grantsReduced, effectiveGrants };
    }

    async afterDeploy(app: DeployableAppEntity, prior: DeployIntegrationEntity, manifest: AppManifest,
        deployedDigest: string, resolvedUrl: string | null, by: string, deploymentId: string) {
        return this.withGate(app.appId, prior.envName, async (row, manager) => {
            if (row.deployedAttemptId != null && BigInt(row.deployedAttemptId) >= BigInt(deploymentId))
                return this.view(row, manifest);
            const plan = this.planDelivery(row, manifest);
            const priorReasons = this.approvedReasons(row);
            const declaredGrants = manifest.grants ?? [];
            const grantReasonsChanged = declaredGrants
                .filter(grant => plan.effectiveGrants.includes(grant.code) && priorReasons.get(grant.code) !== grant.reason)
                .map(grant => grant.code);
            const approvedDomains = this.parseDomains(row);
            const declaredDomains = this.domainsForEnv(row, manifest);
            approvedDomains[row.envName] = row.deployedDigest === null ? declaredDomains
                : (approvedDomains[row.envName] ?? []).filter(d => declaredDomains.includes(d));
            const hasLiveApproval = row.approvedAt != null || row.state === "approved";
            const needsApproval = !hasLiveApproval || plan.grantsAdded.length > 0 ||
                grantReasonsChanged.length > 0 || plan.pendingDomains.length > 0;
            row.state = needsApproval ? "pending" : "approved";
            row.pendingReasonJson = needsApproval ? JSON.stringify({
                grantsAdded: plan.grantsAdded, grantReasonsChanged, domainsAdded: plan.pendingDomains,
            }) : null;
            row.grantsApproved = JSON.stringify(plan.effectiveGrants);
            row.approvedGrantReasonsJson = JSON.stringify(Object.fromEntries([...priorReasons].filter(([code]) => plan.effectiveGrants.includes(code))));
            row.domainsApproved = JSON.stringify(approvedDomains);
            row.deployedDigest = deployedDigest;
            row.deployedManifestJson = JSON.stringify(manifest);
            row.deployedAttemptId = deploymentId;
            await this.catalogWriteback(app, row.envName, {
                baseUrl: resolvedUrl, grants: plan.effectiveGrants, enabled: hasLiveApproval && !!resolvedUrl,
            }, manager);
            await manager.getRepository(DeployIntegrationEntity).save(row);
            return this.view(row, manifest);
        });
    }

    approve(actor: GateActor, app: DeployableAppEntity, envName: string, deploymentId: string) {
        return this.decide(actor, app, envName, deploymentId, true);
    }

    reject(actor: GateActor, app: DeployableAppEntity, envName: string, deploymentId: string) {
        return this.decide(actor, app, envName, deploymentId, false);
    }

    private async decide(actor: GateActor, app: DeployableAppEntity, envName: string, deploymentId: string, approve: boolean) {
        const result = await this.withGate(app.appId, envName, async (row, manager) => {
            if (row.state !== "pending" || String(row.deployedAttemptId) !== deploymentId)
                throw new ConflictException("STALE_DEPLOYMENT_APPROVAL");
            const attempt = await manager.getRepository(DeploymentEntity).findOne({
                where: { deploymentId, appId: app.appId, envName, attemptPhase: "healthy" },
            });
            if (!attempt?.manifestSnapshotJson || attempt.manifestDigest !== row.deployedDigest)
                throw new ConflictException("DEPLOYMENT_NOT_READY_FOR_APPROVAL");
            const manifest = JSON.parse(attempt.manifestSnapshotJson) as AppManifest;
            const hadLiveApproval = row.approvedAt != null;
            if (approve) {
                const grants = manifest.grants ?? [];
                row.grantsApproved = JSON.stringify(grants.map(g => g.code));
                row.approvedGrantReasonsJson = JSON.stringify(Object.fromEntries(grants.map(g => [g.code, g.reason])));
                row.domainsApproved = JSON.stringify({ ...this.parseDomains(row), [envName]: this.domainsForEnv(row, manifest) });
                row.approvedBy = actor.id;
                row.approvedAt = new Date();
            }
            row.state = approve ? "approved" : "rejected";
            row.pendingReasonJson = null;
            await this.catalogWriteback(app, envName, {
                baseUrl: attempt.resolvedUrl, grants: this.parseGrants(row),
                enabled: (approve || hadLiveApproval) && !!attempt.resolvedUrl,
            }, manager);
            await manager.getRepository(DeployIntegrationEntity).save(row);
            return this.view(row, manifest);
        });
        await this.operationLogs.createLog({
            module: "deploy-integration", action: approve ? "integration-approve" : "integration-reject",
            description: `Integration decision for ${app.name}/${envName} (deployment ${deploymentId})`,
            userId: actor.id, status: "success",
        });
        return result;
    }

    private withGate<T>(appId: string, envName: string, work: (row: DeployIntegrationEntity, manager: EntityManager) => Promise<T>): Promise<T> {
        return databaseTransaction(this.integrations.manager, async manager => {
            const row = await manager.getRepository(DeployIntegrationEntity).findOne({
                where: { appId, envName },
                ...(manager.connection.options.type === "mysql" ? { lock: { mode: "pessimistic_write" as const } } : {}),
            });
            if (!row) throw new ConflictException("DEPLOYMENT_NOT_READY_FOR_APPROVAL");
            return work(row, manager);
        });
    }

    private approvedReasons(row: DeployIntegrationEntity): Map<string, string> {
        if (row.approvedGrantReasonsJson)
            return new Map(Object.entries(JSON.parse(row.approvedGrantReasonsJson) as Record<string, string>));
        return new Map();
    }

    view(row: DeployIntegrationEntity, manifest: AppManifest) {
        if (row.deployedManifestJson) manifest = JSON.parse(row.deployedManifestJson) as AppManifest;
        const declaredGrants = (manifest.grants ?? []).map((g) => g.code);
        const approvedGrants = this.parseGrants(row);
        return {
            appId: row.appId,
            envName: row.envName,
            state: row.state,
            grantsApproved: approvedGrants,
            declaredGrants,
            requestedGrants: manifest.grants ?? [],
            approvalDeploymentId: row.state === "pending" && row.deployedAttemptId != null ? String(row.deployedAttemptId) : null,
            effectiveGrants: approvedGrants.filter((c) => declaredGrants.includes(c)),
            domainsApproved: this.parseDomains(row),
            declaredDomains: this.domainsByEnv(manifest),
            pendingReason: row.pendingReasonJson ? JSON.parse(row.pendingReasonJson) : null,
            deployedDigest: row.deployedDigest,
            approvedBy: row.approvedBy,
            approvedAt: row.approvedAt,
        };
    }

    /** 服务目录回写(fail-closed:未批准 = disabled / grants=[])。 */
    async catalogWriteback(
        app: DeployableAppEntity,
        envName: string,
        input: { baseUrl: string | null; grants: string[]; enabled: boolean },
        manager?: EntityManager,
    ): Promise<void> {
        const key = catalogKey(app.name, envName);
        const scope = app.serviceScope ? (envName === "prod" ? app.serviceScope : `${app.serviceScope}-${envName}`) : null;
        const existing = await this.services.getRawByKey(key, manager);
        const entry = {
            name: `${app.name} (${envName})`,
            // 目录的 baseUrl 必须是合法 http(s) URL(service-registry 校验,
            // 2026-11-10 真实实例实测);部署域的 resolvedUrl 是裸主机名口径,
            // 写回边界统一补 http:// scheme(自托管默认,TLS 由代理层终结)。
            baseUrl: toCatalogUrl(input.baseUrl) ?? existing?.baseUrl ?? "http://unwired.invalid",
            // ServiceEntry.scope 类型是 string|undefined(不接受 null,registry
            // validate 会对 null 调 trim 崩溃);无 scope 时省略该键,语义等价。
            ...(scope ? { scope } : {}),
            enabled: input.enabled,
            entryType: "none" as const,
            trustLevel: "third-party" as const,
            grants: input.grants,
        };
        await this.services.upsert(key, entry, "deployment", {
            expectedRevision: existing ? existing.configurationRevision : 0,
            ...(existing ? { expectedServiceId: existing.id } : {}),
        }, manager);
    }

    private domainsByEnv(manifest: AppManifest): Record<string, string[]> {
        return manifest.domains ?? {};
    }

    private domainsForEnv(row: DeployIntegrationEntity, manifest: AppManifest): string[] {
        return (manifest.domains ?? {})[row.envName] ?? [];
    }

    private parseGrants(row: DeployIntegrationEntity): string[] {
        try {
            return JSON.parse(row.grantsApproved) as string[];
        } catch {
            return [];
        }
    }

    private parseDomains(row: DeployIntegrationEntity): Record<string, string[]> {
        try {
            return JSON.parse(row.domainsApproved) as Record<string, string[]>;
        } catch {
            return {};
        }
    }
}

export function catalogKey(appName: string, envName: string): string {
    return `deploy-${appName}-${envName}`;
}
