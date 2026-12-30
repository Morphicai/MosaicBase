import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { matches } from "@mosaic-base/permission";
import { UserType } from "../../shared/enums/user.enum";
import { SERVICE_ADMIN_SCOPE } from "../oauth/oauth.service";
import { PermService } from "../perm/perm.service";
import { ApplicationDiscoveryService } from "../service-ops/manifest/application-discovery.service";
import { PortalDomainService } from "../service-ops/portal-domain.service";
import { ServiceEntry, ServiceRegistryService } from "../service-ops/service-registry.service";

export interface ServiceGovernanceActor {
    id: string;
    account?: string;
    type?: UserType;
}

@Injectable()
export class ServiceGovernanceMcpService {
    constructor(
        private readonly permissions: PermService,
        private readonly registry: ServiceRegistryService,
        private readonly discovery: ApplicationDiscoveryService,
        private readonly domains: PortalDomainService,
    ) {}

    async execute(name: string, params: Record<string, unknown>, user: ServiceGovernanceActor, scopes: string[]): Promise<unknown> {
        const actor = this.actorOf(user);
        switch (name) {
            case "service_list":
                await this.assertPermission(user, "platform:service:read");
                return { items: await this.registry.list() };
            case "service_list_applications":
                await this.assertPermission(user, "platform:service:read");
                return { items: await this.discovery.list() };
            case "service_get_application":
                await this.assertPermission(user, "platform:service:read");
                return this.discovery.status(String(params.key));
            case "portal_domain_list":
                await this.assertPermission(user, "platform:service:read");
                return this.domains.list();
            case "portal_domain_history":
                await this.assertPermission(user, "platform:service:read");
                return { origin: String(params.origin), revisions: await this.domains.history(params.origin) };

            case "service_upsert_manual": {
                await this.assertPermission(user, "platform:service:write");
                const { key, expectedRevision, expectedServiceId, ...entry } = params;
                if (Object.prototype.hasOwnProperty.call(entry, "adminEsmApp")) {
                    throw new BadRequestException("APPLICATION_ESMAPP_APPROVAL_REQUIRED");
                }
                return this.registry.upsertManual(String(key), entry as unknown as ServiceEntry, actor, {
                    expectedRevision: Number(expectedRevision),
                    ...(expectedServiceId !== undefined ? { expectedServiceId: Number(expectedServiceId) } : {}),
                });
            }
            case "service_remove_manual":
                await this.assertPermission(user, "platform:service:write");
                await this.registry.remove(String(params.key), actor, {
                    expectedServiceId: Number(params.expectedServiceId),
                    expectedRevision: Number(params.expectedRevision),
                });
                return { key: String(params.key), removed: true };
            case "service_register_application":
                await this.assertPermission(user, "platform:service:write");
                return this.discovery.register(String(params.origin), actor);
            case "service_approve_application": {
                await this.assertPermission(user, "platform:service:write");
                const elevated = params.esmAppEntries !== undefined || params.trustEsmAppCode !== undefined;
                if (elevated) {
                    if (!scopes.includes(SERVICE_ADMIN_SCOPE)) throw new Error("insufficient_scope");
                    this.assertSuperAdmin(user, "APPLICATION_ESMAPP_APPROVAL_REQUIRED");
                }
                return this.discovery.approve(String(params.key), {
                    expectedServiceId: Number(params.expectedServiceId),
                    expectedRevision: Number(params.expectedRevision),
                    expectedSourceRevision: Number(params.expectedSourceRevision),
                    expectedDeploymentAttempt: params.expectedDeploymentAttempt === undefined
                        ? null
                        : (params.expectedDeploymentAttempt as string | null),
                    expectedFingerprint: String(params.expectedFingerprint),
                    grants: params.grants as string[],
                    ...(params.pageEntries !== undefined ? {
                        pageEntries: params.pageEntries as Parameters<ApplicationDiscoveryService["approve"]>[1]["pageEntries"],
                    } : {}),
                    ...(params.esmAppEntries !== undefined ? { esmAppEntries: params.esmAppEntries as string[] } : {}),
                    ...(params.trustEsmAppCode === true ? { trustEsmAppCode: true as const } : {}),
                }, actor, { approveEsmApp: Boolean(elevated && user.type === UserType.SUPER_ADMIN) });
            }
            case "service_set_application_enabled":
                await this.assertPermission(user, "platform:service:write");
                return this.discovery.setEnabled(String(params.key), {
                    expectedServiceId: Number(params.expectedServiceId),
                    expectedRevision: Number(params.expectedRevision),
                }, Boolean(params.enabled));
            case "service_remove_application":
                await this.assertPermission(user, "platform:service:write");
                await this.discovery.remove(String(params.key), {
                    expectedServiceId: Number(params.expectedServiceId),
                    expectedRevision: Number(params.expectedRevision),
                    expectedSourceRevision: Number(params.expectedSourceRevision),
                }, actor);
                return { key: String(params.key), removed: true };

            case "portal_domain_preview":
                await this.assertPermission(user, "platform:service:write");
                return this.domains.preview(params.configuration);
            case "portal_domain_publish":
                await this.assertPermission(user, "platform:service:write");
                return this.domains.publish({
                    expectedVersion: Number(params.expectedVersion),
                    configuration: params.configuration,
                }, actor);
            case "portal_domain_approve_request":
                await this.assertPermission(user, "platform:service:write");
                return this.domains.approve(String(params.requestId), actor);
            case "portal_domain_disable":
                await this.assertPermission(user, "platform:service:write");
                return this.domains.disable({
                    origin: params.origin,
                    expectedVersion: Number(params.expectedVersion),
                }, actor);
            case "portal_domain_rollback":
                await this.assertPermission(user, "platform:service:write");
                return this.domains.rollback({
                    origin: params.origin,
                    expectedVersion: Number(params.expectedVersion),
                    version: Number(params.version),
                }, actor);

            case "service_revoke_esmapp":
                this.assertSuperAdmin(user);
                return this.discovery.revokeEsmApp(String(params.key), {
                    expectedServiceId: Number(params.expectedServiceId),
                    expectedRevision: Number(params.expectedRevision),
                }, actor);
            case "portal_domain_set_identity":
                this.assertSuperAdmin(user);
                return this.domains.setIdentity({
                    origin: params.origin,
                    expectedVersion: Number(params.expectedVersion),
                    identity: params.identity,
                }, actor);
            default:
                throw new Error("tool_not_found");
        }
    }

    private actorOf(user: ServiceGovernanceActor): string {
        const account = typeof user.account === "string" ? user.account.trim() : "";
        return account || String(user.id);
    }

    private async assertPermission(user: ServiceGovernanceActor, required: string): Promise<void> {
        const held = await this.permissions.findUserPermissionCodes(String(user.id), user.type ?? UserType.ORDINARY_USER);
        if (!held.some(code => matches(code, required))) {
            throw new ForbiddenException("SERVICE_MANAGEMENT_ACCESS_DENIED");
        }
    }

    private assertSuperAdmin(user: ServiceGovernanceActor, code = "SERVICE_MANAGEMENT_ACCESS_DENIED"): void {
        if (user.type !== UserType.SUPER_ADMIN) {
            throw new ForbiddenException(code);
        }
    }
}
