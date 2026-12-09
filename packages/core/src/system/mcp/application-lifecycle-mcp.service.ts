import { ForbiddenException, Injectable } from "@nestjs/common";
import { matches } from "@mosaic-base/permission";
import { PermService } from "../perm/perm.service";
import { UserType } from "../../shared/enums/user.enum";
import { ManagedRepositoriesService } from "../deploy/repositories/managed-repositories.service";
import { RepositoryGrantsService } from "../deploy/repositories/repository-grants.service";
import { DeployTargetService } from "../deploy/targets/deploy-target.service";
import { AppRegistrationService, digestManifest } from "../deploy/apps/app-registration.service";
import { DeploymentOrchestrationService } from "../deploy/orchestration/deployment-orchestration.service";
import type { AppManifest } from "../deploy/manifest/manifest";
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
    ) {}

    async execute(name: string, params: Record<string, unknown>, actor: ApplicationLifecycleActor): Promise<unknown> {
        if (name.startsWith("deploy_list_") || name.startsWith("deploy_get_")) {
            await this.assertPermission(actor, "platform:deploy:read");
        }
        if (["deploy_preview_application", "deploy_register_application", "deploy_grant_repository_target"].includes(name)) {
            await this.assertPermission(actor, "platform:deploy:write");
        }
        switch (name) {
            case "deploy_list_repositories": {
                const rows = await this.repositories.listRepositories(actor, params.releaseOnly === true);
                return rows.map(row => this.repositoryDto(row));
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
                }));
            case "deploy_get_deployment": {
                const row = await this.orchestration.getForMcp(actor, {
                    deploymentId: params.deploymentId as string | undefined,
                    commandId: params.commandId as string | undefined,
                });
                return this.deploymentDto(row);
            }
            case "deploy_get_application_status":
                return this.applicationStatusDto(await this.orchestration.applicationStatusForMcp({
                    appId: String(params.appId),
                    envName: params.envName as string | undefined,
                    targetId: params.targetId as string | undefined,
                }));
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
                    confirmVolumesRemoved: params.confirmVolumesRemoved === true, deferProjection: true,
                });
                return {
                    ...await this.deploymentDto(outcome.deployment),
                    integration: outcome.integration ? this.integrationDto(outcome.integration) : null,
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

    private repositoryDto(row: any) {
        return {
            id: row.id,
            path: row.path,
            name: row.name,
            visibility: row.visibility,
            archived: row.archived,
            defaultBranch: row.defaultBranch,
            releaseEligible: row.releaseEligible,
            connection: { id: row.connectionId, name: row.connectionName, provider: row.connectionProvider },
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

    private applicationDto(row: any) {
        return {
            appId: String(row.appId), name: row.name, codeSourceId: String(row.codeSourceId),
            manifestDigest: row.manifestDigest, manifest: this.manifestDto(row.manifest), createdAt: row.createdAt,
        };
    }

    private manifestDto(manifest: AppManifest) {
        return {
            name: manifest.name,
            domains: Object.fromEntries(Object.entries(manifest.domains ?? {}).map(([env, domains]) => [env, [...domains]])),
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

    private async deploymentListDto(rows: any[]) {
        return Promise.all(rows.map(row => this.deploymentDto(row)));
    }

    private async deploymentDto(row: any) {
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
        return {
            deploymentId: String(row.deploymentId), commandId: row.clientCommandId ?? null,
            appId: String(row.appId), targetId: String(row.targetId), envName: row.envName,
            attemptPhase: row.attemptPhase, state: row.state, checkedAt: row.checkedAt ?? null,
            isStale: row.isStale === true, isDeploying: row.isDeploying === true,
            manifestDigest: row.manifestDigest ?? null, sourceRevision: row.sourceRevision ?? null,
            resolvedUrl: safeUrl(row.resolvedUrl, allowedHosts), supplierConsoleUrl: safeUrl(row.supplierConsoleUrl, allowedHosts),
            createdAt: row.createdAt,
        };
    }

    private async applicationStatusDto(result: any) {
        return {
            application: this.applicationDto(this.applications.sanitize(result.application)),
            environments: await Promise.all(result.environments.map(async (group: any) => ({
                envName: group.envName,
                targetId: String(group.targetId),
                latestAttempt: group.latestAttempt ? await this.deploymentDto(group.latestAttempt) : null,
                latestHealthy: group.latestHealthy ? await this.deploymentDto(group.latestHealthy) : null,
                integration: group.integration ? this.integrationDto(group.integration) : null,
            }))),
        };
    }

    private integrationDto(row: any) {
        return {
            state: row.state,
            approvalDeploymentId: row.approvalDeploymentId == null ? null : String(row.approvalDeploymentId),
            declaredDomains: row.declaredDomains,
            domainsApproved: row.domainsApproved,
            pendingReason: row.pendingReason,
        };
    }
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
