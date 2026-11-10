import { Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { DeployIntegrationEntity } from "../entities/deploy-integration.entity";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { AppManifest } from "../manifest/manifest";
import { ServiceRegistryService } from "../../service-ops/service-registry.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";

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
        @InjectRepository(DeploymentEntity)
        private readonly deployments: Repository<DeploymentEntity>,
        private readonly services: ServiceRegistryService,
        private readonly operationLogs: OperationLogService,
    ) {}

    async getOrCreate(appId: string, envName: string, createdBy?: string): Promise<DeployIntegrationEntity> {
        const existing = await this.integrations.findOne({ where: { appId, envName } });
        if (existing) return existing;
        return this.integrations.save(this.integrations.create({
            appId, envName, state: "pending",
            grantsApproved: "[]", domainsApproved: "{}",
            createdBy: createdBy ?? null,
        }));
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

    /**
     * 部署成功后的状态推进:diff 新增/变化 → 待审批(挂起态);
     * 删减落地到已批准集合;写 deployedDigest 基准。
     */
    async afterDeploy(
        app: DeployableAppEntity,
        row: DeployIntegrationEntity,
        manifest: AppManifest,
        deployedDigest: string,
        resolvedUrl: string | null,
        by: string,
    ): Promise<{ state: DeployIntegrationEntity["state"]; effectiveGrants: string[] }> {
        const plan = this.planDelivery(row, manifest);
        const declaredGrants = (manifest.grants ?? []).map((g) => g.code);
        const declaredDomains = this.domainsForEnv(row, manifest);

        let approvedGrants = this.parseGrants(row).filter((c) => declaredGrants.includes(c));
        const approvedDomains = this.parseDomains(row);
        if (row.deployedDigest === null) {
            approvedDomains[row.envName] = declaredDomains;
        } else {
            approvedDomains[row.envName] = (approvedDomains[row.envName] ?? []).filter((d) => declaredDomains.includes(d));
        }

        // 再审批只由新增/变化触发;删减已在上面落到已批准集合(拆线)。
        const reApproval = plan.grantsAdded.length > 0 || plan.pendingDomains.length > 0;
        if (reApproval) {
            row.state = "pending";
            row.pendingReasonJson = JSON.stringify({ grantsAdded: plan.grantsAdded, domainsAdded: plan.pendingDomains });
        } else if (row.state === "approved") {
            row.pendingReasonJson = null;
            approvedGrants = declaredGrants;
        }
        row.grantsApproved = JSON.stringify(approvedGrants);
        row.domainsApproved = JSON.stringify(approvedDomains);
        row.deployedDigest = deployedDigest;
        row.deployedManifestJson = JSON.stringify(manifest);
        await this.integrations.save(row);

        const effectiveGrants = approvedGrants.filter((c) => declaredGrants.includes(c));
        await this.catalogWriteback(app, row.envName, {
            baseUrl: resolvedUrl,
            grants: effectiveGrants,
            enabled: row.state === "approved",
        });
        return { state: row.state, effectiveGrants };
    }

    /** 批准:批准即持久(当前声明全集成为已批基线),目录接线完成。 */
    async approve(actor: GateActor, app: DeployableAppEntity, envName: string) {
        const row = await this.getOrCreate(app.appId, envName, actor.id);
        const manifest = JSON.parse(app.manifestJson) as AppManifest;
        row.state = "approved";
        row.grantsApproved = JSON.stringify((manifest.grants ?? []).map((g) => g.code));
        row.domainsApproved = JSON.stringify(this.domainsByEnv(manifest));
        row.pendingReasonJson = null;
        row.approvedBy = actor.id;
        row.approvedAt = new Date();
        await this.integrations.save(row);

        const latest = await this.deployments.findOne({ where: { appId: app.appId, envName }, order: { createdAt: "DESC" } });
        await this.catalogWriteback(app, envName, {
            baseUrl: latest?.resolvedUrl ?? null,
            grants: (manifest.grants ?? []).map((g) => g.code),
            enabled: true,
        });
        await this.operationLogs.createLog({
            module: "deploy-integration", action: "integration-approve",
            description: `Integration approved for ${app.name}/${envName}`,
            userId: actor.id, afterData: { target: `${app.name}/${envName}` }, status: "success",
        });
        return this.view(row, manifest);
    }

    /** 拒绝:平台能力收回(fail-closed),暴露面不由此闸控制。 */
    async reject(actor: GateActor, app: DeployableAppEntity, envName: string) {
        const row = await this.getOrCreate(app.appId, envName, actor.id);
        const manifest = JSON.parse(app.manifestJson) as AppManifest;
        row.state = "rejected";
        row.grantsApproved = "[]";
        row.pendingReasonJson = null;
        await this.integrations.save(row);
        await this.catalogWriteback(app, envName, { baseUrl: null, grants: [], enabled: false });
        await this.operationLogs.createLog({
            module: "deploy-integration", action: "integration-reject",
            description: `Integration rejected for ${app.name}/${envName}`,
            userId: actor.id, afterData: { target: `${app.name}/${envName}` }, status: "success",
        });
        return this.view(row, manifest);
    }

    view(row: DeployIntegrationEntity, manifest: AppManifest) {
        const declaredGrants = (manifest.grants ?? []).map((g) => g.code);
        const approvedGrants = this.parseGrants(row);
        return {
            appId: row.appId,
            envName: row.envName,
            state: row.state,
            grantsApproved: approvedGrants,
            declaredGrants,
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
    ): Promise<void> {
        const key = catalogKey(app.name, envName);
        const scope = app.serviceScope ? (envName === "prod" ? app.serviceScope : `${app.serviceScope}-${envName}`) : null;
        const existing = await this.services.getRawByKey(key);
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
        });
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
