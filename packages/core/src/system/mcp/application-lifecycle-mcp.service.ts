import { ApplicationDeliveryApprovalService } from "../deploy/orchestration/application-delivery-approval.service";
import { ForbiddenException, Injectable } from "@nestjs/common";
import { matches } from "@mosaic-base/permission";
import { PermService } from "../perm/perm.service";
import { UserType } from "../../shared/enums/user.enum";
import { ManagedRepositoriesService, repositoryHandoff } from "../deploy/repositories/managed-repositories.service";
import { RepositoryGrantsService } from "../deploy/repositories/repository-grants.service";
import { DeployTargetService } from "../deploy/targets/deploy-target.service";
import { AppRegistrationService, digestManifest } from "../deploy/apps/app-registration.service";
import { DeploymentOrchestrationService } from "../deploy/orchestration/deployment-orchestration.service";
import type { AppManifest } from "../deploy/manifest/manifest";
import { ApplicationSecretEnrollmentService } from "../deploy/apps/application-secret-enrollment.service";
import { applicationDeployPermissions } from "../deploy/apps/application-deploy-permissions";
import { ApplicationRuntimeControlService, RuntimeAction } from "../deploy/apps/application-runtime-control.service";

export interface ApplicationLifecycleActor {
    id: string;
    type?: UserType;
}

/** Deployment-only MCP adapter. Domain services retain repository, target and release authorization. */
@Injectable()
export class ApplicationLifecycleMcpService {
    constructor(
        private readonly permissions: PermService,
        private readonly repositories: ManagedRepositoriesService,
        private readonly targets: DeployTargetService,
        private readonly applications: AppRegistrationService,
        private readonly orchestration: DeploymentOrchestrationService,
        private readonly grants: RepositoryGrantsService,
        private readonly runtime: ApplicationRuntimeControlService,
        private readonly enrollments: ApplicationSecretEnrollmentService,
        private readonly approvals: ApplicationDeliveryApprovalService,
    ) {}

    async execute(name: string, params: Record<string, unknown>, actor: ApplicationLifecycleActor): Promise<unknown> {
        if (name.startsWith("deploy_list_") || name.startsWith("deploy_get_")) {
            await this.assertPermission(actor, "platform:deploy:read");
        }
        if (["deploy_preview_application", "deploy_register_application", "deploy_sync_application", "deploy_update_environment_configuration", "deploy_start_application_secret_enrollment", "deploy_grant_repository_target"].includes(name)) {
            await this.assertPermission(actor, "platform:deploy:write");
        }
        switch (name) {
            case "deploy_list_repositories": {
                const rows = await this.repositories.listRepositories(actor, params.releaseOnly === true);
                return rows.filter(row => row.connectionState !== "REVOKED").map(row => this.repositoryDto(row));
            }
            case "deploy_list_branches": {
                const result = await this.repositories.branches(actor, String(params.repositoryId), Number(params.page ?? 1));
                return {
                    items: result.items.map(item => ({ name: item.name, sha: item.sha })),
                    nextPage: result.nextPage,
                };
            }
            case "deploy_list_targets":
                return (await this.targets.list()).map(row => this.targetDto(row));
            case "deploy_list_applications":
                return (await this.applications.list()).map(row => this.applicationDto(row));
            case "deploy_list_deployments":
                return this.deploymentListDto(await this.orchestration.historyForMcp({
                    appId: params.appId as string | undefined,
                    envName: params.envName as string | undefined,
                    targetId: params.targetId as string | undefined,
                    limit: params.limit as number | undefined,
                }), actor);
            case "deploy_get_deployment": {
                const row = await this.orchestration.getForMcp(actor, {
                    deploymentId: params.deploymentId as string | undefined,
                    commandId: params.commandId as string | undefined,
                });
                return this.deploymentDto(row, await applicationDeployPermissions(this.permissions, actor));
            }
            case "deploy_get_application_status":
                return this.applicationStatusDto(await this.orchestration.applicationStatusForMcp(actor, {
                    appId: String(params.appId),
                    envName: params.envName as string | undefined,
                    targetId: params.targetId as string | undefined,
                }));
            case "deploy_get_approval_candidate":
                return this.approvals.candidate(actor, approvalScope(params));
            case "deploy_approve_integration":
                return this.approvals.approveIntegration(actor, {
                    ...approvalScope(params), deploymentId: String(params.deploymentId),
                    expectedManifestDigest: String(params.expectedManifestDigest),
                });
            case "deploy_approve_application":
                return this.approvals.approveApplication(actor, {
                    ...approvalScope(params), deploymentId: String(params.deploymentId), serviceId: String(params.serviceId),
                    expectedServiceRevision: Number(params.expectedServiceRevision), expectedSourceRevision: Number(params.expectedSourceRevision),
                    expectedFingerprint: String(params.expectedFingerprint), grants: params.grants as string[],
                    pageEntries: params.pageEntries as Parameters<ApplicationDeliveryApprovalService["approveApplication"]>[1]["pageEntries"],
                });
            case "deploy_get_origin_preview":
                return this.orchestration.previewOrigins(actor, {
                    appId: String(params.appId), envName: String(params.envName), targetId: String(params.targetId),
                });
            case "deploy_preview_application": {
                const preview = await this.applications.previewFromRepository(actor, String(params.repositoryId), String(params.branch));
                return {
                    commitSha: preview.commitSha,
                    manifestDigest: digestManifest(preview.manifest),
                    manifest: this.manifestDto(preview.manifest),
                    domainConflicts: [...preview.domainConflicts],
                };
            }
            case "deploy_register_application": {
                const registered = await this.applications.registerFromRepository(actor, String(params.repositoryId),
                    String(params.branch), String(params.expectedCommitSha));
                return this.applicationDto(registered);
            }
            case "deploy_sync_application":
                return this.applications.syncFromRepository(actor, String(params.appId),
                    String(params.expectedCommitSha), String(params.expectedManifestDigest));
            case "deploy_get_environment_configuration":
                return this.applications.environmentConfiguration(actor, String(params.appId), String(params.envName));
            case "deploy_update_environment_configuration":
                return this.applications.setEnvOverrides(actor, String(params.appId), String(params.envName),
                    params.overrides as Record<string, string>, {
                        manifestDigest: String(params.manifestDigest), configRevision: String(params.expectedConfigRevision),
                    });
            case "deploy_start_application_secret_enrollment":
                return this.enrollments.start(actor, String(params.appId), String(params.envName), String(params.key));
            case "deploy_get_application_secret_enrollment":
                return this.enrollments.get(actor, String(params.enrollmentId));
            case "deploy_grant_repository_target": {
                const grant = await this.grants.grant(actor, String(params.repositoryId), String(params.targetId));
                return {
                    id: grant.id, repositoryId: grant.repositoryId, targetId: String(grant.targetId),
                    version: grant.version, state: grant.state, verifiedAt: grant.verifiedAt ?? null,
                    lastOperationCode: grant.lastOperationCode ?? null,
                };
            }
            case "deploy_start_application":
            case "deploy_stop_application":
            case "deploy_restart_application": {
                const action = name.slice("deploy_".length).split("_")[0] as RuntimeAction;
                const outcome = await this.runtime.execute(actor, {
                    appId: String(params.appId), envName: String(params.envName), targetId: String(params.targetId),
                }, action);
                return {
                    accepted: outcome.accepted, action: outcome.action, fresh: outcome.fresh,
                    ...await this.deploymentDto(outcome.deployment),
                };
            }
            case "deploy_trigger_deployment": {
                const outcome = await this.orchestration.triggerDeploy(actor, {
                    appId: String(params.appId), envName: String(params.envName), targetId: String(params.targetId),
                    clientCommandId: String(params.commandId), manifestDigest: String(params.manifestDigest),
                    expectedCommitSha: params.expectedCommitSha as string | undefined,
                    confirmVolumesRemoved: params.confirmVolumesRemoved === true, deferProjection: true,
                });
                return {
                    ...await this.deploymentDto(outcome.deployment),
                    integration: outcome.integration ? this.integrationDto(outcome.integration, String(params.envName)) : null,
                };
            }
            default:
                throw new Error("tool_not_found");
        }
    }

    private async assertPermission(actor: ApplicationLifecycleActor, required: string): Promise<void> {
        const held = await this.permissions.findUserPermissionCodes(actor.id, actor.type ?? UserType.ORDINARY_USER);
        if (!held.some(permission => matches(permission, required))) {
            throw new ForbiddenException({ code: "DEPLOYMENT_ACCESS_DENIED", message: "DEPLOYMENT_ACCESS_DENIED" });
        }
    }

    private repositoryDto(row: Awaited<ReturnType<ManagedRepositoriesService["listRepositories"]>>[number]) {
        return {
            id: row.id,
            path: row.path,
            name: row.name,
            visibility: row.visibility,
            archived: row.archived,
            defaultBranch: row.defaultBranch,
            releaseEligible: row.releaseEligible,
            connection: { id: row.connectionId, name: row.connectionName, provider: row.connectionProvider, state: row.connectionState },
            handoffVerification: row.connectionState === "READY" ? "snapshot" : "unavailable",
            ...(row.connectionState === "READY" ? {
                handoff: repositoryHandoff({ id: row.connectionId, provider: row.connectionProvider, instanceId: row.instanceId }, {
                    id: row.remoteId, path: row.path, namespace: { id: row.namespaceId, path: row.namespacePath }, defaultBranch: row.defaultBranch,
                }),
            } : {}),
        };
    }

    private targetDto(row: any) {
        const source = row.capabilities && typeof row.capabilities === "object" ? row.capabilities : {};
        const capabilities = {
            envInjection: source.envInjection === true,
            healthCheck: source.healthCheck === true,
            rollback: source.rollback === true,
            failureSummary: source.failureSummary === true,
            persistentVolumes: source.persistentVolumes === true,
            gitDeployKey: source.gitDeployKey === true,
            prebuiltImage: source.prebuiltImage === true,
            managedCloud: source.managedCloud === true,
            ...(typeof source.pollBudgetPerMinute === "number" && Number.isFinite(source.pollBudgetPerMinute)
                ? { pollBudgetPerMinute: source.pollBudgetPerMinute } : {}),
        };
        return {
            targetId: String(row.targetId), name: row.name, driverKey: row.driverKey, capabilities,
            state: row.state, cloudLabeled: row.cloudLabeled === true,
            lastProbeAt: row.lastProbeAt ?? null, lastProbeOk: row.lastProbeOk === true, createdAt: row.createdAt,
        };
    }

    private applicationDto(row: any, environments?: readonly string[]) {
        return {
            appId: String(row.appId), name: row.name, displayName: row.displayName, displayNameSource: row.displayNameSource,
            codeSourceId: String(row.codeSourceId),
            manifestDigest: row.manifestDigest, manifest: this.manifestDto(row.manifest, environments), createdAt: row.createdAt,
        };
    }

    private manifestDto(manifest: AppManifest, environments?: readonly string[]) {
        return {
            name: manifest.name,
            ...(manifest.displayName ? { displayName: manifest.displayName } : {}),
            domains: Object.fromEntries(Object.entries(manifest.domains ?? {}).filter(([env]) => !environments || environments.includes(env)).map(([env, domains]) => [env, [...domains]])),
            services: (manifest.services ?? []).map(service => ({
                key: service.key,
                source: { type: service.source.type, ...("branch" in service.source && service.source.branch ? { branch: service.source.branch } : {}) },
                buildPack: service.build.pack,
                ...(service.port !== undefined ? { port: service.port } : {}),
                ...(service.healthCheck !== undefined ? { healthCheck: service.healthCheck } : {}),
                volumes: (service.volumes ?? []).map(volume => ({ name: volume.name, mount: volume.mount })),
            })),
            env: Object.entries(manifest.env ?? {}).map(([key, entry]) => ({ key, kind: entry.kind, required: entry.required === true })),
        };
    }

    private async deploymentListDto(rows: any[], actor: ApplicationLifecycleActor) {
        const can = await applicationDeployPermissions(this.permissions, actor);
        return Promise.all(rows.map(row => this.deploymentDto(row, can)));
    }

    private async deploymentDto(row: any, can?: (required: string) => boolean) {
        const [application, target] = await Promise.all([
            this.applications.get(String(row.appId)).catch(() => null),
            this.targets.get(String(row.targetId)).catch(() => null),
        ]);
        const allowedHosts = new Set<string>();
        if (target?.baseUrl) addHost(allowedHosts, target.baseUrl);
        if (application) {
            const manifest = JSON.parse(application.manifestJson) as AppManifest;
            for (const domain of manifest.domains?.[row.envName] ?? []) allowedHosts.add(domain.toLowerCase());
        }
        const discloseRevision = !can || (application && can(`deploy:${row.envName}:${application.name}`));
        const privateHosts = new Set<string>();
        if (discloseRevision && typeof row.privateOriginUrl === "string") addHost(privateHosts, row.privateOriginUrl);
        const privateOriginUrl = safeUrl(row.privateOriginUrl, privateHosts);
        return {
            deploymentId: String(row.deploymentId), commandId: row.clientCommandId ?? null,
            appId: String(row.appId), targetId: String(row.targetId), envName: row.envName,
            attemptPhase: row.attemptPhase, state: row.state, checkedAt: row.checkedAt ?? null,
            isStale: row.isStale === true, isDeploying: row.isDeploying === true,
            manifestDigest: row.manifestDigest ?? null, sourceRevision: discloseRevision || !row.expectedCommitSha ? row.sourceRevision ?? null : null,
            expectedCommitSha: discloseRevision ? row.expectedCommitSha ?? null : null,
            sourceFailureCode: discloseRevision ? row.sourceFailureCode ?? null : null,
            privateOriginUrl, originFailureCode: discloseRevision ? row.originFailureCode ?? null : null,
            resolvedUrl: row.privateOriginUrl ? (row.resolvedUrl ? privateOriginUrl : null) : safeUrl(row.resolvedUrl, allowedHosts), supplierConsoleUrl: safeUrl(row.supplierConsoleUrl, allowedHosts),
            createdAt: row.createdAt,
        };
    }

    private async applicationStatusDto(result: any) {
        return {
            application: this.applicationDto(this.applications.sanitize(result.application), result.allowedEnvironments),
            environments: await Promise.all(result.environments.map(async (group: any) => ({
                envName: group.envName,
                targetId: String(group.targetId),
                latestAttempt: group.latestAttempt ? await this.deploymentDto(group.latestAttempt) : null,
                latestHealthy: group.latestHealthy ? await this.deploymentDto(group.latestHealthy) : null,
                currentRunning: group.currentRunning ?? null,
                portalRoutes: group.portalRoutes ?? null,
                integration: group.integration ? this.integrationDto(group.integration, group.envName) : null,
            }))),
        };
    }

    private integrationDto(row: any, env: string) {
        const scoped = (domains: Record<string, string[]> | undefined) => domains && Object.hasOwn(domains, env) ? { [env]: domains[env] } : {};
        return {
            state: row.state,
            approvalDeploymentId: row.approvalDeploymentId == null ? null : String(row.approvalDeploymentId),
            declaredDomains: scoped(row.declaredDomains),
            domainsApproved: scoped(row.domainsApproved),
            pendingReason: row.pendingReason,
        };
    }
}

function approvalScope(params: Record<string, unknown>) {
    return { appId: String(params.appId), envName: String(params.envName), targetId: String(params.targetId) };
}

function addHost(hosts: Set<string>, value: string): void {
    try {
        const url = new URL(value);
        if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) hosts.add(url.hostname.toLowerCase());
    } catch { /* Invalid stored configuration never becomes an MCP URL allowlist entry. */ }
}

function safeUrl(value: unknown, allowedHosts: Set<string>): string | null {
    if (typeof value !== "string") return null;
    try {
        const url = new URL(value);
        if (url.protocol !== "http:" && url.protocol !== "https:") return null;
        if (url.username || url.password || !allowedHosts.has(url.hostname.toLowerCase())) return null;
        url.search = "";
        url.hash = "";
        return url.toString();
    } catch {
        return null;
    }
}
