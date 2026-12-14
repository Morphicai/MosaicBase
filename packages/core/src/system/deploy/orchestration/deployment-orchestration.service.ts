import { deploymentOriginHealth, ORIGIN_HEALTH_FAILURES } from "./deployment-origin-health";
import { ApplicationDeclarationEntity } from "../../service-ops/manifest/application-declaration.entity";
import { ServiceRegistryEntity } from "../../service-ops/service-registry.entity";
import { DeployIntegrationEntity } from "../entities/deploy-integration.entity";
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
import { AppManifest, EnvEntry, ManifestService, manifestOrigin, parseAppManifest } from "../manifest/manifest";
import { DeployInput, DeploySourceType, FailureSummary } from "../contract/supplier-contract";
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
import { deploymentWriteLock, lockDeployableApp } from "../apps/deployable-app-lock";
import { applicationSecretLocation, storeApplicationSecret } from "../apps/application-secret";
import { applicationDeployPermissions, requireApplicationDeployPermission } from "../apps/application-deploy-permissions";
import { digestManifest, environmentConfigRevision, environmentOverrides, normalizeManagedManifest } from "../apps/app-registration.service";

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
    expectedCommitSha?: string;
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

    async previewOrigins(actor: DeployActor, input: Pick<TriggerDeployInput, "appId" | "envName" | "targetId" | "manifestDigest">) {
        const app = await this.apps.findOne({ where: { appId: input.appId } });
        if (!app) throw new NotFoundException("APP_NOT_FOUND");
        // Authorization FIRST, on the same app snapshot: a caller without deploy permission for the environment must
        // not learn (by comparing PERMISSION_DENIED vs DEPLOY_CONFIGURATION_CHANGED) whether a candidate digest is the
        // current declaration.
        await this.assertDeployPerm(actor, input.envName, app.name);
        // Bind the preview to ONE declaration snapshot. The app row read above carries both manifestJson and
        // manifestDigest; the digest the caller expected is checked against THAT row, and everything below (env
        // check, manifestOrigin, integration delivery plan) is computed from the same row. The response echoes the
        // digest so the client can refuse a preview that was computed for a declaration it no longer shows.
        // This is a read-time check, NOT a lock: a concurrent writer may change the row right after this read. The
        // client therefore treats the echoed digest as the identity of the preview and rejects any mismatch.
        if (input.manifestDigest && input.manifestDigest !== app.manifestDigest)
            throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
        const target = await this.targets.findOne({ where: { targetId: input.targetId } });
        if (!target) throw new NotFoundException("TARGET_NOT_FOUND");
        const manifest = JSON.parse(app.manifestJson) as AppManifest;
        if (!Object.hasOwn(manifest.domains, input.envName)) throw new BadRequestException("DEPLOY_ENV_NOT_DECLARED");
        const origin = manifestOrigin(manifest, input.envName);
        if (!origin && !manifest.domains[input.envName].length) throw new BadRequestException("DEPLOYMENT_ORIGIN_REQUIRED");
        const integration = await this.gate.find(app.appId, input.envName);
        return {
            domains: integration ? this.gate.planDelivery(integration, manifest).deliverDomains : manifest.domains[input.envName],
            origin: origin ?? null,
            manifestDigest: app.manifestDigest,
        };
    }

    async triggerDeploy(actor: DeployActor, input: TriggerDeployInput) {
        const app = await this.apps.findOne({ where: { appId: input.appId } });
        if (!app) throw new NotFoundException("APP_NOT_FOUND");
        const manifest = JSON.parse(app.manifestJson) as AppManifest;

        // 部署权限码 deploy:{env}:{app}(通配匹配,不手写 includes)。
        await this.assertDeployPerm(actor, input.envName, app.name);
        const suppliedSha = input.expectedCommitSha?.toLowerCase();
        if (input.clientCommandId && !input.manifestDigest) throw new BadRequestException("DEPLOYMENT_MANIFEST_DIGEST_REQUIRED");
        const existing = await this.findOriginalCommand(actor, input, suppliedSha);
        if (existing) return this.deploymentResult(app, existing, input.envName);
        if (input.manifestDigest && input.manifestDigest !== app.manifestDigest)
            throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
        if (!Object.hasOwn(manifest.domains, input.envName))
            throw new BadRequestException("DEPLOY_ENV_NOT_DECLARED");

        const target = await this.targets.findOne({ where: { targetId: input.targetId } });
        if (!target) throw new NotFoundException("TARGET_NOT_FOUND");
        if (target.state !== "active") throw new BadRequestException("TARGET_DISABLED");
        if (!target.lastProbeOk) throw new BadRequestException("TARGET_UNREACHABLE");
        const previous = await this.previousSupplierApp(app.appId, target.targetId, input.envName);
        if (target.driverKey === "coolify-api" && previous?.supplierAppId) {
            const previousService = previous.manifestSnapshotJson
                ? (JSON.parse(previous.manifestSnapshotJson) as AppManifest).services[0] : null;
            if ((previousService && supplierSetup(previousService, app.repoRef) !== supplierSetup(manifest.services[0], app.repoRef))
                || (!previousService && previous.manifestDigest && previous.manifestDigest !== app.manifestDigest))
                throw new ConflictException("DEPLOY_TARGET_CONFIGURATION_UNSUPPORTED");
        }

        const gateRow = await this.gate.getOrCreate(app.appId, input.envName, actor.id);
        const declaredOrigin = manifestOrigin(manifest, input.envName);
        if (!declaredOrigin && !manifest.domains[input.envName].length) throw new BadRequestException("DEPLOYMENT_ORIGIN_REQUIRED");
        if (declaredOrigin && !input.manifestDigest) throw new BadRequestException("DEPLOYMENT_MANIFEST_DIGEST_REQUIRED");
        const plan = this.gate.planDelivery(gateRow, manifest);
        const protectedProxyDomain = declaredOrigin || previous?.privateOriginUrl
            ? await this.approvedProxyDomain(gateRow, previous) : undefined;

        const volumesRemoved = this.removedVolumes(gateRow, manifest);
        if (volumesRemoved.length > 0 && !input.confirmVolumesRemoved) {
            throw new BadRequestException({ message: "CONFIRM_VOLUMES_REMOVAL", code: "CONFIRM_VOLUMES_REMOVAL", volumes: volumesRemoved });
        }

        const { envs, secretRevisions } = await this.resolveEnvs(app, input.envName, manifest, actor.id);
        if (target.driverKey === "coolify-api" && previous?.supplierAppId) {
            const attempts = await this.deployments.find({ appId: app.appId, targetId: target.targetId,
                envName: input.envName, supplierAppId: previous.supplierAppId });
            if (attempts.some(attempt => previousManagedKeys(attempt).some(key => !Object.hasOwn(envs, key))))
                throw new ConflictException("DEPLOY_ENV_REMOVAL_UNSUPPORTED");
        }
        const configRevision = environmentConfigRevision(app, input.envName);
        const runtimeIdentity = randomBytes(32).toString("hex");
        envs[DEPLOYMENT_IDENTITY_ENV] = runtimeIdentity;
        const service = manifest.services[0];
        const source = await this.buildSource(app, service, actor.id, target.targetId);
        let expectedCommitSha: string | undefined;
        if ((input.clientCommandId || declaredOrigin) && source.type === "git-deploykey" && source.managedKeyId) {
            if ((input.clientCommandId && !suppliedSha) || (suppliedSha && !/^[0-9a-f]{40}$/.test(suppliedSha)))
                throw new BadRequestException("DEPLOYMENT_EXPECTED_COMMIT_REQUIRED");
            const { current, commitSha, manifestYaml } = await this.repositoryGrants!.confirmedReleaseManifest(app.codeSourceId, source.branch, suppliedSha);
            const parsed = parseAppManifest(manifestYaml);
            if (!/^[0-9a-f]{40}$/i.test(commitSha) || (suppliedSha && commitSha.toLowerCase() !== suppliedSha) || !parsed.ok
                || normalizeManagedManifest(parsed.manifest, current.remote.sshUrl, source.branch) !== app.repoRef
                || source.url !== app.repoRef || digestManifest(parsed.manifest) !== app.manifestDigest)
                throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
            expectedCommitSha = commitSha.toLowerCase();
        } else if (suppliedSha) {
            throw new BadRequestException("DEPLOYMENT_EXPECTED_COMMIT_UNSUPPORTED");
        }
        const commandFingerprint = input.clientCommandId ? this.commandFingerprint(input, expectedCommitSha) : null;
        const deployInput: DeployInput = {
            appName: app.name,
            envName: input.envName,
            source,
            build: service.build,
            port: service.port,
            healthCheckPath: service.healthCheck,
            envs,
            domains: plan.deliverDomains,
            ...(protectedProxyDomain ? { protectedProxyDomain } : {}),
            volumes: service.volumes,
        };

        const driver = this.registry.get(target.driverKey);
        if (!driver) throw new BadRequestException("UNKNOWN_DRIVER");
        const targetConfig = await this.targetService.driverTarget(target, `deploy:${app.name}:${input.envName}`);

        const deployment = this.deployments.create({
            appId: app.appId, targetId: target.targetId, envName: input.envName,
            activeKey: `${app.appId}:${input.envName}`, attemptPhase: "submitting",
            manifestDigest: app.manifestDigest, manifestSnapshotJson: app.manifestJson,
            privateOriginUrl: declaredOrigin ?? null,
            managedEnvKeysJson: JSON.stringify(Object.keys(envs).filter(key => key !== DEPLOYMENT_IDENTITY_ENV).sort()),
            runtimeIdentityDigest: digestDeploymentIdentity(runtimeIdentity),
            runtimeInvalidatedAt: new Date(),
            managedRepoKeyId: source.type === "git-deploykey" ? source.managedKeyId ?? null : null,
            isDeploying: true, startedBy: actor.id,
            clientCommandId: input.clientCommandId ?? null, commandFingerprint, expectedCommitSha: expectedCommitSha ?? null,
        });
        try {
            await serviceRegistrationTransaction(this.deployments.manager, async manager => {
                const current = await lockDeployableApp(manager, app.appId);
                if (current.manifestDigest !== app.manifestDigest || environmentConfigRevision(current, input.envName) !== configRevision)
                    throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
                for (const [key, revision] of secretRevisions) {
                    const { ref, caller } = applicationSecretLocation(app.appId, key);
                    const active = await this.secrets.internalActiveValue(ref, input.envName, caller, manager);
                    if ((active ? String(active.valueId) : null) !== revision)
                        throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
                }
                const currentTarget = await manager.getRepository(DeployTargetEntity)
                    .findOne({ where: { targetId: input.targetId }, ...deploymentWriteLock(manager) });
                if (!currentTarget || currentTarget.state !== "active" || !currentTarget.lastProbeOk)
                    throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
                const attempts = manager.getRepository(DeploymentEntity);
                if (declaredOrigin || previous?.privateOriginUrl) {
                    const integration = await manager.getRepository(DeployIntegrationEntity).findOne(gateRow.integrationId, deploymentWriteLock(manager));
                    if (!integration || integration.deployedAttemptId !== gateRow.deployedAttemptId
                        || integration.domainsApproved !== gateRow.domainsApproved
                        || await this.approvedProxyDomain(integration, previous, manager) !== protectedProxyDomain)
                        throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
                }
                const latest = await attempts.findOne({
                    where: { appId: app.appId, targetId: target.targetId, envName: input.envName, supplierAppId: Not(IsNull()) },
                    order: { deploymentId: "DESC" },
                });
                if (latest?.deploymentId !== previous?.deploymentId) throw new ConflictException("DEPLOY_CONFIGURATION_CHANGED");
                await attempts.save(deployment);
            });
        } catch (error) {
            const recovered = await this.findOriginalCommand(actor, input, suppliedSha);
            if (recovered) return this.deploymentResult(app, recovered, input.envName);
            if (await this.deployments.findOne({ where: { activeKey: deployment.activeKey! } }))
                throw new ConflictException("DEPLOYMENT_IN_PROGRESS");
            throw error;
        }
        try {
            const knownHandle = previous?.supplierAppId ? { supplierAppId: previous.supplierAppId, url: previous.resolvedUrl } : undefined;
            const handle = await driver.ensureApp(targetConfig, deployInput, knownHandle);
            deployment.supplierAppId = handle.supplierAppId;
            deployment.resolvedUrl = deployment.privateOriginUrl ?? handle.url ?? plan.deliverDomains[0] ?? null;
            await this.deployments.update(deployment.deploymentId, { supplierAppId: deployment.supplierAppId, resolvedUrl: deployment.resolvedUrl });
            const { deploymentRef, applicationBound } = await driver.deploy(targetConfig, handle, deployInput);
            deployment.supplierDeploymentRef = deploymentRef;
            deployment.supplierAcceptanceBound = applicationBound === true;
            deployment.attemptPhase = "queued";
        } catch {
            // The provider may have accepted the action before the response was lost. Do not retry it.
            deployment.attemptPhase = "unknown";
            deployment.activeKey = null;
            deployment.isDeploying = false;
            if (deployment.expectedCommitSha) deployment.sourceFailureCode = "DEPLOYMENT_SOURCE_REVISION_UNCONFIRMED";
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

    private previousSupplierApp(appId: string, targetId: string, envName: string) {
        return this.deployments.findOne({
            where: { appId, targetId, envName, supplierAppId: Not(IsNull()) }, order: { deploymentId: "DESC" },
        });
    }

    private async approvedProxyDomain(gate: DeployIntegrationEntity, previous: DeploymentEntity | undefined,
        manager = this.deployments.manager): Promise<string | undefined> {
        if (gate.directoryServiceId == null || !previous?.supplierAppId) return;
        const service = await manager.getRepository(ServiceRegistryEntity).findOne(gate.directoryServiceId);
        const source = await manager.getRepository(ApplicationDeclarationEntity).findOne(gate.directoryServiceId);
        if (!service || !source?.activeFingerprint || source.activeDeploymentAttempt == null) return;
        const active = await manager.getRepository(DeploymentEntity).findOne(source.activeDeploymentAttempt);
        if (!active || String(active.appId) !== String(gate.appId) || active.envName !== gate.envName
            || String(active.targetId) !== String(previous.targetId) || active.supplierAppId !== previous.supplierAppId) return;
        const hostname = new URL(service.baseUrl).hostname;
        const snapshot = active.manifestSnapshotJson && JSON.parse(active.manifestSnapshotJson) as AppManifest;
        if (snapshot && snapshot.domains[gate.envName]?.includes(hostname)) return hostname;
    }

    private async deploymentResult(app: DeployableAppEntity, deployment: DeploymentEntity, envName: string) {
        const integration = await this.gate.find(app.appId, envName);
        const manifest = JSON.parse((deployment.privateOriginUrl && deployment.manifestSnapshotJson) || app.manifestJson) as AppManifest;
        const sanitized = this.sanitize(deployment);
        return {
            deployment: sanitized,
            fresh: !deployment.isStale && deployment.checkedAt != null,
            alert: null,
            failureSummary: sanitized.failureSummary as FailureSummary | null,
            integration: integration ? this.gate.view(integration, manifest) : null,
        };
    }

    private async findOriginalCommand(actor: DeployActor, input: TriggerDeployInput, suppliedSha?: string) {
        if (!input.clientCommandId) return undefined;
        const original = await this.deployments.findOne({ where: { startedBy: actor.id, clientCommandId: input.clientCommandId } });
        if (original && ((original.expectedCommitSha ?? undefined) !== suppliedSha
            || original.commandFingerprint !== this.commandFingerprint(input, suppliedSha)))
            throw new ConflictException("DEPLOYMENT_COMMAND_REUSED");
        return original;
    }

    private commandFingerprint(input: TriggerDeployInput, expectedCommitSha?: string): string {
        return createHash("sha256").update(JSON.stringify({
            appId: input.appId,
            envName: input.envName,
            targetId: input.targetId,
            manifestDigest: input.manifestDigest,
            confirmVolumesRemoved: input.confirmVolumesRemoved === true,
            ...(expectedCommitSha !== undefined ? { expectedCommitSha } : {}),
        })).digest("hex");
    }

    async history(appId?: string, actor?: DeployActor) {
        const rows = appId
            ? await this.deployments.find({ where: { appId }, order: { deploymentId: "DESC" } })
            : await this.deployments.find({ order: { deploymentId: "DESC" } });
        const views = rows.map(row => this.sanitize(row));
        if (!actor || !rows.some(row => row.privateOriginUrl)) return views;
        const can = await applicationDeployPermissions(this.permService, actor);
        const apps = new Map((await this.apps.find()).map(app => [String(app.appId), app.name]));
        return views.map(view => this.restrictPrivateOrigin(view, can, apps.get(String(view.appId))));
    }

    async refreshForAdmin(actor: DeployActor, deploymentId: string) {
        const attempt = await this.deployments.findOne({ where: { deploymentId } });
        if (attempt?.privateOriginUrl) {
            const app = await this.apps.findOne({ where: { appId: attempt.appId } });
            if (!app) throw new ForbiddenException("PERMISSION_DENIED");
            await this.assertDeployPerm(actor, attempt.envName, app.name);
        }
        return this.refreshProjection(actor, deploymentId);
    }

    private restrictPrivateOrigin(view: ReturnType<DeploymentOrchestrationService["sanitize"]>,
        can: (permission: string) => boolean, appName?: string) {
        if (!view.privateOriginUrl || (appName && can(`deploy:${view.envName}:${appName}`))) return view;
        const redact = (value: string | null) => value?.replaceAll(view.privateOriginUrl!, "[redacted]") ?? null;
        return { ...view, privateOriginUrl: null, resolvedUrl: null, supplierConsoleUrl: redact(view.supplierConsoleUrl),
            stateRaw: redact(view.stateRaw), failureSummary: view.failureSummary && {
                ...view.failureSummary, tail: view.failureSummary.tail?.map((line: string) => redact(line)),
            } };
    }

    async integrationViewsForAdmin(actor: DeployActor, app: DeployableAppEntity, views: ReturnType<DeployIntegrationService["view"]>[]) {
        const bindings = Object.entries(JSON.parse(app.privateOriginBindingsJson ?? "{}") as Record<string, { hostname: string }>);
        if (!bindings.length) return views;
        const can = await applicationDeployPermissions(this.permService, actor);
        const hidden = new Map(bindings.filter(([env]) => !can(`deploy:${env}:${app.name}`))
            .map(([env, binding]) => [env, binding.hostname]));
        const restrict = (env: string, domains: string[]) => domains.filter(domain => hidden.get(env) !== domain);
        const scope = (map: Record<string, string[]>) => Object.fromEntries(Object.entries(map)
            .map(([env, domains]) => [env, restrict(env, domains)]));
        return views.map(view => ({
            ...view, declaredDomains: scope(view.declaredDomains), domainsApproved: scope(view.domainsApproved),
            pendingReason: view.pendingReason?.domainsAdded
                ? { ...view.pendingReason, domainsAdded: restrict(view.envName, view.pendingReason.domainsAdded) } : view.pendingReason,
        }));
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

    async applicationStatusForMcp(actor: DeployActor, filter: { appId: string; envName?: string; targetId?: string }) {
        const application = await this.apps.findOne({ where: { appId: filter.appId } });
        if (!application) throw new NotFoundException("APP_NOT_FOUND");
        const can = await applicationDeployPermissions(this.permService, actor);
        const canRead = (env: string) => can(`deploy:${env}:${application.name}`);
        if (filter.envName !== undefined) requireApplicationDeployPermission(can, `deploy:${filter.envName}:${application.name}`);
        const where = { appId: application.appId, ...(filter.envName ? { envName: filter.envName } : {}) };
        const rows = (await this.deployments.find({ where, order: { deploymentId: "DESC" } })).filter(row => canRead(row.envName));
        const integrations = (await this.gate.listForApp(application.appId)).filter(row => canRead(row.envName));
        const manifest = JSON.parse(application.manifestJson) as AppManifest;
        const allowedEnvironments = Object.keys(manifest.domains).filter(env => canRead(env) && (!filter.envName || filter.envName === env));
        const groups = new Map<string, DeploymentEntity[]>();
        for (const row of rows) {
            if (filter.targetId !== undefined && String(row.targetId) !== filter.targetId) continue;
            const key = `${row.envName}:${row.targetId}`;
            const attempts = groups.get(key) ?? [];
            attempts.push(row);
            groups.set(key, attempts);
        }
        const portals = new Map(await Promise.all(integrations.map(async integration => [integration.envName, {
            integration: this.gate.view(integration, manifest),
            portal: await this.gate.portalRoutes(integration, rows),
        }] as const)));
        const environments = [...groups.values()].map(attempts => {
            const { envName, targetId } = attempts[0];
            const context = portals.get(envName);
            const portal = context?.portal;
            const evidence = portal?.runtime?.targetId === String(targetId) ? portal.runtime : null;
            return {
                envName, targetId: String(targetId),
                latestAttempt: this.sanitize(attempts[0]),
                latestHealthy: attempts.find(row => row.attemptPhase === "healthy") ? this.sanitize(attempts.find(row => row.attemptPhase === "healthy")!) : null,
                currentRunning: evidence?.verified ? {
                    state: "verified", deploymentId: evidence.deploymentId, sourceRevision: evidence.sourceRevision,
                    checkedAt: evidence.checkedAt,
                } : { state: evidence?.checkedAt ? "stale" : "unknown", deploymentId: null, sourceRevision: null, checkedAt: evidence?.checkedAt ?? null },
                portalRoutes: portal ? {
                    scope: portal.scope, state: portal.state, checkedAt: portal.checkedAt, candidate: portal.candidate, approved: portal.approved,
                    runningDeploymentId: evidence?.verified && portal.runtimeMatchesApproval ? evidence.deploymentId : null,
                } : null,
                integration: context?.integration ?? null,
            };
        });
        return { application, allowedEnvironments, environments };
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
        const config = await this.targetService.driverTarget(target, `deploy-health:${target.name}`);
        const wasUnknown = deployment.state === "unknown";
        const outcome = await this.projection.pollOnce(deployment, driver, config, {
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
        const targetConfig = await this.targetService.driverTarget(target, `deploy-refresh:${deploymentId}`);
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
            const correlated = report.applicationMatch !== "mismatched"
                && (report.applicationMatch === "matched" || deployment.supplierAcceptanceBound);
            const fullReceiptSha = correlated && report.sourceRevision && /^[0-9a-f]{40}$/i.test(report.sourceRevision)
                ? report.sourceRevision.toLowerCase() : null;
            const terminalReceipt = ["succeeded", "failed", "cancelled"].includes(report.state);
            deployment.sourceRevision = deployment.expectedCommitSha
                ? terminalReceipt ? fullReceiptSha : null
                : report.sourceRevision ?? deployment.sourceRevision;
            deployment.supplierConsoleUrl = report.consoleUrl ?? deployment.supplierConsoleUrl;
            deployment.attemptPhase = report.state === "succeeded" ? "verifying" : report.state;
            if (deployment.expectedCommitSha && (report.applicationMatch === "mismatched" ||
                (terminalReceipt && !fullReceiptSha))) {
                deployment.attemptPhase = "unknown";
                deployment.state = "unknown";
                deployment.isStale = true;
                deployment.activeKey = null;
                deployment.isDeploying = false;
                deployment.sourceFailureCode = "DEPLOYMENT_SOURCE_REVISION_UNCONFIRMED";
                fresh = false;
            } else if (deployment.expectedCommitSha && terminalReceipt
                && fullReceiptSha && fullReceiptSha !== deployment.expectedCommitSha) {
                deployment.attemptPhase = "failed";
                deployment.state = "failed";
                deployment.sourceFailureCode = "DEPLOYMENT_SOURCE_REVISION_MISMATCH";
            } else if (report.state === "failed") {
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
                const snapshot = deployment.manifestSnapshotJson && JSON.parse(deployment.manifestSnapshotJson) as AppManifest;
                if (deployment.privateOriginUrl && fresh && deployment.state === "healthy") {
                    const failure = await deploymentOriginHealth(deployment.privateOriginUrl,
                        (snapshot && snapshot.services[0].healthCheck) || "/healthz");
                    if (failure) {
                        deployment.state = "unhealthy";
                        deployment.stateRaw = failure;
                    }
                }
                if (fresh && deployment.state === "healthy") {
                    deployment.resolvedUrl = deployment.privateOriginUrl ?? await driver.readUrl(targetConfig, handle);
                    const app = await this.apps.findOne({ where: { appId: deployment.appId } });
                    if (app && snapshot && deployment.manifestDigest) {
                        const actor = deployment.startedBy ?? "system";
                        const gate = await this.gate.getOrCreate(app.appId, deployment.envName, actor);
                        try {
                            await this.gate.afterDeploy(app, gate, snapshot, deployment.manifestDigest,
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

    private async resolveEnvs(app: DeployableAppEntity, envName: string, manifest: AppManifest, caller: string) {
        const overrides = environmentOverrides(app, envName);
        const envs: Record<string, string> = Object.create(null);
        const secretRevisions = new Map<string, string | null>();
        for (const [key, entry] of Object.entries(manifest.env ?? {})) {
            if (entry.kind === "secret") {
                const location = applicationSecretLocation(app.appId, key);
                const secret = await this.secrets.readVersionedInternal(location.ref, envName, location.caller);
                secretRevisions.set(key, secret?.revision ?? null);
                if (secret?.value !== undefined) envs[key] = secret.value;
                else if (entry.required !== false) throw new BadRequestException(`SECRET_VALUE_MISSING:${key}`);
                continue;
            }
            const resolved = await this.resolveEnvEntry(app, envName, key, entry, overrides[key], caller);
            if (resolved !== null) envs[key] = resolved;
        }
        return { envs, secretRevisions };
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
        await serviceRegistrationTransaction(this.apps.manager, async manager => {
            const app = await lockDeployableApp(manager, appId);
            const can = await applicationDeployPermissions(this.permService, actor, manager);
            requireApplicationDeployPermission(can, "platform:deploy:write");
            requireApplicationDeployPermission(can, `deploy:${envName}:${app.name}`);
            await storeApplicationSecret(this.secrets, manager, app, envName, key, value);
        });
        await this.operationLogs.createLog({
            module: "deploy-orchestration", action: "deploy-secret-fill",
            description: "Application environment secret stored",
            userId: actor.id, afterData: { appId, envName, key }, status: "success",
        }, { redactFailure: true });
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
            expectedCommitSha: row.expectedCommitSha,
            sourceFailureCode: row.sourceFailureCode,
            manifestDigest: row.manifestDigest,
            supplierConsoleUrl: row.supplierConsoleUrl,
            privateOriginUrl: row.privateOriginUrl ?? null,
            originFailureCode: ORIGIN_HEALTH_FAILURES.find(code => code === row.stateRaw) ?? null,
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

function previousManagedKeys(attempt: DeploymentEntity): string[] {
    if (attempt.managedEnvKeysJson) return JSON.parse(attempt.managedEnvKeysJson);
    if (!attempt.manifestSnapshotJson) return [];
    return Object.keys((JSON.parse(attempt.manifestSnapshotJson) as AppManifest).env ?? {});
}

function generatedEnvRef(appName: string, key: string): string {
    return `deploy-env/GEN_${appName.replace(/-/g, "_").toUpperCase()}_${key}`;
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
