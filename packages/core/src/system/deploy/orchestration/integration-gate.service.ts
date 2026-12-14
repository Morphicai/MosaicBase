import { createHash } from "node:crypto";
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
import { applicationDeclarationWithProof, applicationRuntimeEvidence } from "./application-runtime-evidence";
import { deploymentWriteLock, lockDeployableApp } from "../apps/deployable-app-lock";

/** Supplier domain approval and application declaration approval have independent lifecycles. */
export interface GateActor { id: string; }

type ApprovalGuard = (manager: EntityManager, row: DeployIntegrationEntity, attempt: DeploymentEntity) => Promise<void>;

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
            if (row.directoryServiceId == null) continue;
            const service = await services.findOne({ where: { id: row.directoryServiceId }, ...deploymentWriteLock(manager) });
            if (!service) continue;
            const key = service.key;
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
        const domains = this.parseDomains(row);
        const approvedDomains = Object.hasOwn(domains, row.envName) ? domains[row.envName] : [];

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
        const result = await this.withGate(app.appId, prior.envName, async (row, manager) => {
            if (row.deployedAttemptId != null && BigInt(row.deployedAttemptId) >= BigInt(deploymentId))
                return { view: this.view(row, manifest), observeServiceId: null };
            const plan = this.planDelivery(row, manifest);
            const approvedDomains = this.parseDomains(row);
            const declaredDomains = this.domainsForEnv(row, manifest);
            approvedDomains[row.envName] = row.deployedDigest === null ? declaredDomains
                : (Object.hasOwn(approvedDomains, row.envName) ? approvedDomains[row.envName] : []).filter(d => declaredDomains.includes(d));
            const hasLiveApproval = row.approvedAt != null || row.state === "approved";
            const needsApproval = !hasLiveApproval || plan.pendingDomains.length > 0;
            row.state = needsApproval ? "pending" : "approved";
            row.pendingReasonJson = needsApproval ? JSON.stringify({ domainsAdded: plan.pendingDomains }) : null;
            row.domainsApproved = JSON.stringify(approvedDomains);
            row.deployedDigest = deployedDigest;
            row.deployedManifestJson = JSON.stringify(manifest);
            row.deployedAttemptId = deploymentId;
            let observeServiceId: number | null = null;
            if (resolvedUrl) {
                const origin = toCatalogUrl(resolvedUrl)!;
                const services = manager.getRepository(ServiceRegistryEntity);
                const sources = manager.getRepository(ApplicationDeclarationEntity);
                let service = row.directoryServiceId == null ? null : await services.findOne(row.directoryServiceId);
                if (row.directoryServiceId != null && (!service || !(await sources.findOne(service.id))?.deploymentAttempt))
                    throw new ConflictException("DEPLOYMENT_DIRECTORY_OWNERSHIP_CONFLICT");
                if (!service) {
                    const key = catalogKey(app.appId, row.envName);
                    if (await this.services.getRawByKey(key, manager))
                        throw new ConflictException("APPLICATION_DEPLOYMENT_REGISTRATION_CONFLICT");
                    await this.services.upsert(key, {
                        name: `${app.name} (${row.envName})`, baseUrl: origin,
                        enabled: true, entryType: "none", trustLevel: "third-party", grants: [],
                    }, by, { expectedRevision: 0 }, manager);
                    service = await this.services.getRawByKey(key, manager) ?? null;
                    if (!service) throw new ConflictException("DEPLOYMENT_DIRECTORY_OWNERSHIP_CONFLICT");
                    row.directoryServiceId = service.id;
                }
                const attached = await sources.findOne(service.id);
                if (attached?.deploymentAttempt) {
                    const owner = await manager.getRepository(DeploymentEntity).findOne(attached.deploymentAttempt);
                    if (owner && (String(owner.appId) !== String(app.appId) || owner.envName !== row.envName))
                        throw new ConflictException("DEPLOYMENT_DIRECTORY_OWNERSHIP_CONFLICT");
                }
                await this.discovery.configure(manager, service.id, origin, {
                    deploymentAttempt: String(deploymentId), runtimeProof: runtimeProof ?? null,
                });
                if (service.enabled) observeServiceId = service.id;
            }
            await manager.getRepository(DeployIntegrationEntity).save(row);
            return { view: this.view(row, manifest), observeServiceId };
        }, true);
        if (result.observeServiceId != null) void this.discovery.observe(result.observeServiceId).catch(() => undefined);
        return result.view;
    }

    async portalRoutes(row: DeployIntegrationEntity, attempts: DeploymentEntity[]) {
        const scope = "environment" as const;
        if (row.directoryServiceId == null) return { scope, state: "waiting", checkedAt: null, candidate: null, approved: null, runtime: null };
        const manager = this.integrations.manager;
        const [service, source, routes] = await Promise.all([
            manager.getRepository(ServiceRegistryEntity).findOne(row.directoryServiceId),
            applicationDeclarationWithProof(manager, row.directoryServiceId),
            manager.getRepository(ServiceRegistryEntity).find({ declarationOwnerId: row.directoryServiceId }),
        ]);
        if (!service || !source) return { scope, state: "unknown", checkedAt: null, candidate: null, approved: null, runtime: null };
        const owned = (id: string | null) => id == null ? null : attempts.find(attempt =>
            String(attempt.deploymentId) === id && attempt.attemptPhase === "healthy" && String(attempt.appId) === String(row.appId) && attempt.envName === row.envName) ?? null;
        const candidateAttempt = source.candidate?.deploymentAttempt === source.deploymentAttempt ? owned(source.deploymentAttempt) : null;
        const approvedAttempt = owned(source.activeDeploymentAttempt);
        const evidence = candidateAttempt ? await applicationRuntimeEvidence(manager, service, source) : null;
        const runtime = evidence?.requiresVerification && evidence.deploymentId && evidence.targetId ? {
            deploymentId: evidence.deploymentId, targetId: evidence.targetId, checkedAt: evidence.checkedAt,
            verified: evidence.verified, sourceRevision: evidence.sourceRevision,
        } : null;
        const same = source.candidate?.integrationFingerprint === source.activeFingerprint && service.baseUrl === source.origin;
        const state = !service.enabled ? "stopped" : source.error && (source.checkedAt || source.error !== "APPLICATION_SOURCE_UNVERIFIED") ? "failed"
            : !candidateAttempt || (evidence?.requiresVerification && !evidence.verified) ? "waiting" : same ? "active" : "pending";
        return {
            scope, state, checkedAt: source.checkedAt,
            candidate: candidateAttempt ? {
                deploymentId: String(candidateAttempt.deploymentId), targetId: String(candidateAttempt.targetId),
                paths: source.candidate!.declaration.entries.flatMap(entry => entry.type === "page" ? [entry.pathPattern] : []).filter(portalPath).sort(),
            } : null,
            approved: source.activeFingerprint ? {
                deploymentId: approvedAttempt ? String(approvedAttempt.deploymentId) : null, targetId: approvedAttempt ? String(approvedAttempt.targetId) : null,
                paths: routes.flatMap(route => route.entryType === "zone" && route.pathPattern ? [route.pathPattern] : []).filter(portalPath).sort(),
            } : null,
            runtime: service.enabled ? runtime : null,
            runtimeMatchesApproval: same,
        };
    }

    approve(actor: GateActor, app: DeployableAppEntity, envName: string, deploymentId: string, authorize?: ApprovalGuard) {
        return this.decide(actor, app, envName, deploymentId, true, authorize);
    }

    reject(actor: GateActor, app: DeployableAppEntity, envName: string, deploymentId: string) {
        return this.decide(actor, app, envName, deploymentId, false);
    }

    private async decide(actor: GateActor, app: DeployableAppEntity, envName: string, deploymentId: string, approve: boolean, authorize?: ApprovalGuard) {
        const result = await this.withGate(app.appId, envName, async (row, manager) => {
            if (row.state !== "pending" || String(row.deployedAttemptId) !== deploymentId)
                throw new ConflictException("STALE_DEPLOYMENT_APPROVAL");
            const attempt = await manager.getRepository(DeploymentEntity).findOne({
                where: { deploymentId, appId: app.appId, envName, attemptPhase: "healthy" },
            });
            if (!attempt?.manifestSnapshotJson || attempt.manifestDigest !== row.deployedDigest)
                throw new ConflictException("DEPLOYMENT_NOT_READY_FOR_APPROVAL");
            await authorize?.(manager, row, attempt);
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

export function catalogKey(appId: string, envName: string): string {
    const identity = createHash("sha256").update(JSON.stringify([String(appId), envName])).digest("hex").slice(0, 40);
    return `deploy-${identity}`;
}


export function portalPath(path: string) {
    return path.startsWith("/") && !path.startsWith("//") && !/[?#\\\x00-\x20\x7f]/.test(path);
}
