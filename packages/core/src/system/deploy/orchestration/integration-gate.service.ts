import { ConflictException, Injectable } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, IsNull, Not, Repository } from "typeorm";
import { DeployIntegrationEntity } from "../entities/deploy-integration.entity";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import { AppManifest } from "../manifest/manifest";
import { ServiceRegistryService } from "../../service-ops/service-registry.service";
import { OperationLogService } from "../../../shared/services/operation-log.service";
import { databaseTransaction } from "../../../shared/database/transaction";
import { ApplicationDiscoveryService } from "../../service-ops/manifest/application-discovery.service";
import { ApplicationDeclarationEntity } from "../../service-ops/manifest/application-declaration.entity";
import { serviceRegistrationTransaction } from "../../service-ops/service-registration";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { deploymentWriteLock, lockDeployableApp } from "../apps/deployable-app-lock";

/** Supplier domain approval and application declaration approval have independent lifecycles. */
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
}

@Injectable()
export class DeployIntegrationService {
    constructor(
        @InjectRepository(DeployIntegrationEntity)
        private readonly integrations: Repository<DeployIntegrationEntity>,
        private readonly services: ServiceRegistryService,
        private readonly operationLogs: OperationLogService,
        private readonly discovery: ApplicationDiscoveryService,
    ) {}

    async getOrCreate(appId: string, envName: string, createdBy?: string): Promise<DeployIntegrationEntity> {
        return serviceRegistrationTransaction(this.integrations.manager, async manager => {
            await lockDeployableApp(manager, appId);
            const store = manager.getRepository(DeployIntegrationEntity);
            const existing = await store.findOne({ where: { appId, envName } });
            if (existing) return existing;
            return store.save(store.create({
                appId, envName, state: "pending",
                grantsApproved: "[]", domainsApproved: "{}",
                createdBy: createdBy ?? null,
            }));
        });
    }

    async find(appId: string, envName: string): Promise<DeployIntegrationEntity | null> {
        return this.integrations.findOne({ where: { appId, envName } });
    }

    async listForApp(appId: string): Promise<DeployIntegrationEntity[]> {
        return this.integrations.find({ where: { appId }, order: { envName: "ASC" } });
    }

    /** Called with the app row locked. The integration keeps ownership even after target history is removed. */
    async removeForApp(manager: EntityManager, app: DeployableAppEntity) {
        const integrations = manager.getRepository(DeployIntegrationEntity);
        const services = manager.getRepository(ServiceRegistryEntity);
        const sources = manager.getRepository(ApplicationDeclarationEntity);
        const rows = await integrations.find({ where: { appId: app.appId }, order: { envName: "ASC" } });
        let removedDirectoryCount = 0;
        for (const row of rows) {
            if (row.deployedAttemptId == null) continue;
            const key = catalogKey(app.name, row.envName);
            const service = await services.findOne({ where: { key }, ...deploymentWriteLock(manager) });
            if (!service) continue;
            const source = await sources.findOne(service.id);
            if (source?.deploymentAttempt == null) continue; // A manual or independently registered service.
            if (source.deploymentAttempt !== String(row.deployedAttemptId))
                throw new ConflictException("DEPLOYMENT_DIRECTORY_OWNERSHIP_CONFLICT");

            if (source.activeFingerprint || source.activeDeclaration || source.publicEnabled ||
                service.manifestVersion !== 2 || service.declarationOwnerId != null || service.entryType !== "none" ||
                service.scope || service.pathPattern || service.embedUrl || Object.keys(service.gatewayTargets ?? {}).length || service.grants?.length ||
                await services.count({ where: [{ declarationOwnerId: service.id }, { parentKey: key }] }) ||
                (await services.find({ select: ["id", "gatewayTargets"], where: { gatewayTargets: Not(IsNull()) } }))
                    .some(entry => Object.values(entry.gatewayTargets ?? {}).some(target => target.serviceKey === key)))
                throw new ConflictException("DEPLOYMENT_APPLICATION_INTEGRATED");

            const removedSource = await sources.delete({ serviceId: service.id, revision: source.revision });
            const removedService = await services.delete({ id: service.id, configurationRevision: service.configurationRevision });
            if (removedSource.affected !== 1 || removedService.affected !== 1)
                throw new ConflictException("DEPLOYMENT_DIRECTORY_OWNERSHIP_CONFLICT");
            removedDirectoryCount++;
        }
        await integrations.delete({ appId: app.appId });
        return removedDirectoryCount;
    }

    /** Resolve the supplier domains allowed for the next deployment. */
    planDelivery(row: DeployIntegrationEntity, manifest: AppManifest): DeliveryPlan {
        const approvedDomains = this.parseDomains(row)[row.envName] ?? [];

        const declaredDomains = this.domainsForEnv(row, manifest);
        // 首次部署:登记声明即下发(部署即暴露),域名基线记为已批准集合。
        // 之后:仅已批准集合下发(新增变更不下发,待审批);声明删减立即
        // 解绑(缩小暴露面无需确认)。
        if (row.deployedDigest === null) {
            return { deliverDomains: declaredDomains, pendingDomains: [] };
        }
        const pendingDomains = declaredDomains.filter((d) => !approvedDomains.includes(d));
        const deliverDomains = approvedDomains.filter((d) => declaredDomains.includes(d));
        return { deliverDomains, pendingDomains };
    }

    async afterDeploy(app: DeployableAppEntity, prior: DeployIntegrationEntity, manifest: AppManifest,
        deployedDigest: string, resolvedUrl: string | null, by: string, deploymentId: string, runtimeProof?: string | null) {
        const outcome = await this.withGate(app.appId, prior.envName, async (row, manager) => {
            if (row.deployedAttemptId != null && BigInt(row.deployedAttemptId) >= BigInt(deploymentId))
                return this.view(row, manifest);
            const plan = this.planDelivery(row, manifest);
            const approvedDomains = this.parseDomains(row);
            const declaredDomains = this.domainsForEnv(row, manifest);
            approvedDomains[row.envName] = row.deployedDigest === null ? declaredDomains
                : (approvedDomains[row.envName] ?? []).filter(d => declaredDomains.includes(d));
            const hasLiveApproval = row.approvedAt != null || row.state === "approved";
            const needsApproval = !hasLiveApproval || plan.pendingDomains.length > 0;
            row.state = needsApproval ? "pending" : "approved";
            row.pendingReasonJson = needsApproval ? JSON.stringify({ domainsAdded: plan.pendingDomains }) : null;
            row.domainsApproved = JSON.stringify(approvedDomains);
            row.deployedDigest = deployedDigest;
            row.deployedManifestJson = JSON.stringify(manifest);
            row.deployedAttemptId = deploymentId;
            if (resolvedUrl) {
                const origin = toCatalogUrl(resolvedUrl)!;
                const key = catalogKey(app.name, row.envName);
                let service = await this.services.getRawByKey(key, manager);
                if (service) {
                    const attached = await manager.getRepository(ApplicationDeclarationEntity).findOne(service.id);
                    if (!attached?.deploymentAttempt) throw new ConflictException("APPLICATION_DEPLOYMENT_REGISTRATION_CONFLICT");
                }
                if (!service) {
                    await this.services.upsert(key, {
                        name: `${app.name} (${row.envName})`, baseUrl: origin,
                        enabled: true, entryType: "none", trustLevel: "third-party", grants: [],
                    }, by, { expectedRevision: 0 }, manager);
                    service = await this.services.getRawByKey(key, manager);
                }
                await this.discovery.configure(manager, service!.id, origin, {
                    deploymentAttempt: String(deploymentId),
                    runtimeProof: runtimeProof ?? null,
                });
            }
            await manager.getRepository(DeployIntegrationEntity).save(row);
            return this.view(row, manifest);
        }, true);
        if (resolvedUrl) {
            const entry = await this.services.getRawByKey(catalogKey(app.name, prior.envName));
            if (entry?.enabled) void this.discovery.observe(entry.id).catch(() => undefined);
        }
        return outcome;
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
            if (approve) {
                row.domainsApproved = JSON.stringify({ ...this.parseDomains(row), [envName]: this.domainsForEnv(row, manifest) });
                row.approvedBy = actor.id;
                row.approvedAt = new Date();
            }
            row.state = approve ? "approved" : "rejected";
            row.pendingReasonJson = null;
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

    private withGate<T>(appId: string, envName: string, work: (row: DeployIntegrationEntity, manager: EntityManager) => Promise<T>, claimsOrigin = false): Promise<T> {
        const transaction = claimsOrigin ? serviceRegistrationTransaction : databaseTransaction;
        return transaction(this.integrations.manager, async manager => {
            await lockDeployableApp(manager, appId);
            const row = await manager.getRepository(DeployIntegrationEntity).findOne({
                where: { appId, envName },
                ...deploymentWriteLock(manager),
            });
            if (!row) throw new ConflictException("DEPLOYMENT_NOT_READY_FOR_APPROVAL");
            return work(row, manager);
        });
    }

    view(row: DeployIntegrationEntity, manifest: AppManifest) {
        if (row.deployedManifestJson) manifest = JSON.parse(row.deployedManifestJson) as AppManifest;
        return {
            appId: row.appId,
            envName: row.envName,
            state: row.state,
            approvalDeploymentId: row.state === "pending" && row.deployedAttemptId != null ? String(row.deployedAttemptId) : null,
            domainsApproved: this.parseDomains(row),
            declaredDomains: this.domainsByEnv(manifest),
            pendingReason: row.pendingReasonJson ? JSON.parse(row.pendingReasonJson) : null,
            deployedDigest: row.deployedDigest,
            approvedBy: row.approvedBy,
            approvedAt: row.approvedAt,
        };
    }

    private domainsByEnv(manifest: AppManifest): Record<string, string[]> {
        return manifest.domains ?? {};
    }

    private domainsForEnv(row: DeployIntegrationEntity, manifest: AppManifest): string[] {
        return (manifest.domains ?? {})[row.envName] ?? [];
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
