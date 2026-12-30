import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import { PermService } from "../../perm/perm.service";
import { ApplicationDiscoveryService } from "../../service-ops/manifest/application-discovery.service";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { GRANT_CODES } from "../../service-ops/service-trust.constants";
import { applicationDeployPermissions, requireApplicationDeployPermission } from "../apps/application-deploy-permissions";
import type { AppActor } from "../apps/app-registration.service";
import { deploymentWriteLock } from "../apps/deployable-app-lock";
import { DeployIntegrationEntity } from "../entities/deploy-integration.entity";
import { DeployTargetEntity } from "../entities/deploy-target.entity";
import { DeployableAppEntity } from "../entities/deployable-app.entity";
import { DeploymentEntity } from "../entities/deployment.entity";
import type { AppManifest } from "../manifest/manifest";
import { applicationDeclarationWithProof, applicationRuntimeEvidence } from "./application-runtime-evidence";
import { DeployIntegrationService, portalPath } from "./integration-gate.service";

interface ApprovalScope { appId: string; envName: string; targetId: string }
interface ApprovalRelease extends ApprovalScope { deploymentId: string }

@Injectable()
export class ApplicationDeliveryApprovalService {
    constructor(
        @InjectRepository(DeployableAppEntity) private readonly apps: Repository<DeployableAppEntity>,
        private readonly permissions: PermService,
        private readonly integration: DeployIntegrationService,
        private readonly discovery: ApplicationDiscoveryService,
    ) {}

    async candidate(actor: AppActor, scope: ApprovalScope) {
        const manager = this.apps.manager;
        await this.authorize(actor, scope, "platform:deploy:read");
        const target = await manager.getRepository(DeployTargetEntity).findOne(scope.targetId);
        if (!target) throw new NotFoundException("TARGET_NOT_FOUND");
        const gate = await this.integration.find(scope.appId, scope.envName);
        const release = gate && await this.currentRelease(manager, gate, scope);
        const current = release && { ...scope, deploymentId: String(release.deploymentId) };
        const available = !!release && target.state === "active" && target.lastProbeOk;
        const integration = gate && current ? {
            state: gate.state,
            declaredDomains: this.domains(gate.deployedManifestJson, scope.envName),
            approval: available && gate.state === "pending" && release.manifestDigest
                ? { ...current, expectedManifestDigest: release.manifestDigest } : null,
        } : { state: "waiting", declaredDomains: [], approval: null };

        const service = gate?.directoryServiceId == null ? undefined
            : await manager.getRepository(ServiceRegistryEntity).findOne(gate.directoryServiceId);
        const source = service && await applicationDeclarationWithProof(manager, service.id);
        if (!service || !source?.deploymentAttempt || source.deploymentAttempt !== String(gate?.deployedAttemptId)
            || service.declarationOwnerId != null || service.manifestVersion !== 2)
            return { ...scope, deploymentId: current?.deploymentId ?? null, integration,
                portal: { state: "waiting", approval: null, paths: [], routes: [], grantCodes: [], approved: null } };

        const approvedRelease = source.activeDeploymentAttempt == null ? undefined : await manager.getRepository(DeploymentEntity).findOne({
            where: { deploymentId: source.activeDeploymentAttempt, appId: scope.appId, envName: scope.envName },
        });
        const approved = source.activeFingerprint ? {
            deploymentId: approvedRelease ? String(approvedRelease.deploymentId) : null,
            targetId: approvedRelease ? String(approvedRelease.targetId) : null,
            paths: (await manager.getRepository(ServiceRegistryEntity).find({ declarationOwnerId: service.id }))
                .flatMap(route => route.entryType === "zone" && route.pathPattern && portalPath(route.pathPattern) ? [route.pathPattern] : [])
                .sort(),
        } : null;
        const candidate = current && source.deploymentAttempt === current.deploymentId && source.candidate?.deploymentAttempt === current.deploymentId
            ? source.candidate : null;
        const alreadyApproved = !!candidate && !!approved && approved.deploymentId === current?.deploymentId
            && candidate.integrationFingerprint === source.activeFingerprint && service.baseUrl === source.origin;
        const verified = available && candidate && (await applicationRuntimeEvidence(manager, service, source, false, true)).verified;
        const paths = candidate?.declaration.entries.flatMap(entry =>
            entry.type === "page" && portalPath(entry.pathPattern) ? [entry.pathPattern] : []).sort() ?? [];
        const routes = candidate?.declaration.entries.flatMap<{ type: string; path: string; scope?: string; permission?: string; entryId?: string; entryName?: string }>(entry => {
            if (entry.type === "page" || entry.type === "asset")
                return portalPath(entry.pathPattern) ? [{ type: entry.type, path: entry.pathPattern, entryId: entry.id,
                    ...(entry.type === "page" && entry.entryName && { entryName: entry.entryName }) }] : [];
            const path = entry.type === "admin" ? entry.embedPath : entry.basePath;
            if (!portalPath(path)) return [];
            return [{ type: entry.type, path, ...(entry.scope ? { scope: entry.scope } : {}),
                ...(entry.type === "admin" ? { permission: entry.permission } : {}) }];
        }) ?? [];
        const grantCodes = GRANT_CODES.filter(code => candidate?.declaration.requests?.some(request => request.code === code));
        return { ...scope, deploymentId: current?.deploymentId ?? null, integration, portal: {
            state: alreadyApproved ? "approved" : !candidate ? "waiting" : verified ? "pending" : "unverified",
            paths, routes, grantCodes, approved,
            approval: current && candidate && verified && !alreadyApproved ? {
                ...current, serviceId: String(service.id), expectedServiceRevision: service.configurationRevision,
                expectedSourceRevision: source.revision, expectedFingerprint: candidate.integrationFingerprint,
            } : null,
        } };
    }

    async approveIntegration(actor: AppActor, input: ApprovalRelease & { expectedManifestDigest: string }) {
        const app = await this.authorize(actor, input, "platform:deploy:approve");
        await this.integration.approve(actor, app, input.envName, input.deploymentId, async (manager, gate, attempt) => {
            await this.authorize(actor, input, "platform:deploy:approve", manager);
            await this.assertCurrent(manager, gate, input);
            if (attempt.manifestDigest !== input.expectedManifestDigest) throw new ConflictException("STALE_DEPLOYMENT_APPROVAL");
        });
        return this.receipt(input);
    }

    async approveApplication(actor: AppActor, input: ApprovalRelease & {
        serviceId: string; expectedServiceRevision: number; expectedSourceRevision: number; expectedFingerprint: string; grants: string[];
        pageEntries?: Parameters<ApplicationDiscoveryService["approve"]>[1]["pageEntries"];
    }) {
        await this.authorize(actor, input, "platform:service:write");
        const gate = await this.integration.find(input.appId, input.envName);
        if (gate?.directoryServiceId == null || String(gate.directoryServiceId) !== input.serviceId)
            throw new ConflictException("STALE_DEPLOYMENT_APPROVAL");
        const service = await this.apps.manager.getRepository(ServiceRegistryEntity).findOne(gate.directoryServiceId);
        if (!service) throw new ConflictException("STALE_DEPLOYMENT_APPROVAL");
        await this.discovery.approve(service.key, {
            expectedServiceId: service.id, expectedRevision: input.expectedServiceRevision,
            expectedSourceRevision: input.expectedSourceRevision, expectedDeploymentAttempt: input.deploymentId,
            expectedFingerprint: input.expectedFingerprint, grants: input.grants, pageEntries: input.pageEntries,
        }, actor.id, { authorize: async (manager, currentService, source) => {
            await this.authorize(actor, input, "platform:service:write", manager);
            const currentGate = await manager.getRepository(DeployIntegrationEntity).findOne({
                where: { appId: input.appId, envName: input.envName }, ...deploymentWriteLock(manager),
            });
            if (currentGate?.directoryServiceId !== currentService.id || currentService.declarationOwnerId != null)
                throw new ConflictException("STALE_DEPLOYMENT_APPROVAL");
            await this.assertCurrent(manager, currentGate, input);
            if (source.activeDeploymentAttempt === input.deploymentId && source.activeFingerprint === input.expectedFingerprint
                && currentService.baseUrl === source.origin)
                throw new ConflictException("APPLICATION_CANDIDATE_CHANGED");
        } });
        return this.receipt(input);
    }

    private async authorize(actor: AppActor, scope: ApprovalScope, permission: string, manager?: EntityManager) {
        const can = await applicationDeployPermissions(this.permissions, actor, manager);
        requireApplicationDeployPermission(can, permission);
        const app = await (manager?.getRepository(DeployableAppEntity) ?? this.apps).findOne(scope.appId);
        if (!app) throw new NotFoundException("APP_NOT_FOUND");
        requireApplicationDeployPermission(can, `deploy:${scope.envName}:${app.name}`);
        if (!Object.hasOwn((JSON.parse(app.manifestJson) as AppManifest).domains, scope.envName))
            throw new ConflictException("DEPLOY_ENV_NOT_DECLARED");
        return app;
    }

    private async currentRelease(manager: EntityManager, gate: DeployIntegrationEntity, scope: ApprovalScope, lock = false) {
        if (gate.deployedAttemptId == null || !gate.deployedDigest || !gate.deployedManifestJson) return;
        const attempts = manager.getRepository(DeploymentEntity);
        const release = await attempts.findOne({ where: {
            deploymentId: gate.deployedAttemptId, appId: scope.appId, envName: scope.envName, targetId: scope.targetId,
            attemptPhase: "healthy", state: "healthy", isStale: false, manifestDigest: gate.deployedDigest,
        }, ...(lock ? deploymentWriteLock(manager) : {}) });
        if (!release?.manifestSnapshotJson || await attempts.findOne({ where: { activeKey: `${scope.appId}:${scope.envName}` } }))
            return;
        return release;
    }

    private async assertCurrent(manager: EntityManager, gate: DeployIntegrationEntity, input: ApprovalRelease) {
        if (String(gate.deployedAttemptId) !== input.deploymentId || !await this.currentRelease(manager, gate, input, true))
            throw new ConflictException("STALE_DEPLOYMENT_APPROVAL");
        const target = await manager.getRepository(DeployTargetEntity).findOne({
            where: { targetId: input.targetId }, ...deploymentWriteLock(manager),
        });
        if (!target) throw new NotFoundException("TARGET_NOT_FOUND");
        if (target.state !== "active" || !target.lastProbeOk) throw new ConflictException("DEPLOYMENT_NOT_READY_FOR_APPROVAL");
    }

    private domains(json: string | null, env: string): string[] {
        if (!json) return [];
        const { domains } = JSON.parse(json) as AppManifest;
        return Object.hasOwn(domains, env) ? domains[env] : [];
    }

    private receipt(input: ApprovalRelease) {
        return { appId: input.appId, envName: input.envName, targetId: input.targetId, deploymentId: input.deploymentId, state: "approved" };
    }
}
