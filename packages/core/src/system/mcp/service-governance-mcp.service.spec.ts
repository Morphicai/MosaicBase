import { randomUUID } from "node:crypto";
import { createServer, Server } from "node:http";
import type { AddressInfo } from "node:net";
import { BadRequestException, ConflictException, ForbiddenException } from "@nestjs/common";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { Connection, createConnection } from "typeorm";
import { UserType } from "../../shared/enums/user.enum";
import { AuthApplicationEntity } from "../client-auth/entities/auth-application.entity";
import { AuthConnectionEntity } from "../client-auth/entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../client-auth/entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../client-auth/entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "../client-auth/entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../client-auth/entities/auth-realm.entity";
import { ClientUserEntity } from "../../business/client-user/entities/client-user.entity";
import { DeployIntegrationEntity } from "../deploy/entities/deploy-integration.entity";
import { DeployTargetEntity } from "../deploy/entities/deploy-target.entity";
import { DeployableAppEntity } from "../deploy/entities/deployable-app.entity";
import { DeploymentEntity } from "../deploy/entities/deployment.entity";
import { MfNamespace } from "../federation/capability-discovery.entity";
import { MfProducer } from "../federation/capability-registry.entity";
import { SERVICE_ADMIN_SCOPE, SERVICE_SCOPES } from "../oauth/oauth.service";
import { ServiceEventEntity } from "../service-ops/entities/service-event.entity";
import { ApplicationDeclarationEntity } from "../service-ops/manifest/application-declaration.entity";
import { ApplicationDiscoveryService } from "../service-ops/manifest/application-discovery.service";
import { PortalDomainRequest, PortalDomainRevision } from "../service-ops/portal-domain.entity";
import { PortalDomainService } from "../service-ops/portal-domain.service";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { normalizeMcpFailure } from "./mcp-errors";
import { McpModule } from "./mcp.module";
import { McpService } from "./mcp.service";
import { McpToolsRegistry } from "./mcp-tools.registry";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { ServiceGovernanceMcpService } from "./service-governance-mcp.service";

jest.mock("../../shared/libs/log4js/log4j.util", () => ({ Logger: { log: jest.fn(), error: jest.fn() } }));

describe("ServiceGovernanceMcpService", () => {
    const registryTools = new McpToolsRegistry();
    const env = { ...process.env };
    const primaryOrigin = "https://main.mosaic.test";
    const mappedOrigin = "https://phase2.mosaic.test";
    let db: Connection;
    let registry: ServiceRegistryService;
    let discovery: ApplicationDiscoveryService;
    let domains: PortalDomainService;
    let heldPermissions: string[];
    let permissions: { findUserPermissionCodes: jest.Mock };
    let audit: { log: jest.Mock };
    let governance: ServiceGovernanceMcpService;
    let mcp: McpService;
    let tokenScopes: string[];
    let currentUser: { id: string; account: string; type: UserType; credentialVersion: number };

    beforeEach(async () => {
        process.env.MOSAIC_PORTAL_PUBLIC_URL = primaryOrigin;
        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";
        heldPermissions = ["*"];
        tokenScopes = [...SERVICE_SCOPES, SERVICE_ADMIN_SCOPE];
        currentUser = { id: "1", account: "admin", type: UserType.SUPER_ADMIN, credentialVersion: 0 };
        const config = createDatabaseConfig({
            synchronize: true,
            entities: [
                ServiceRegistryEntity,
                ServiceEventEntity,
                ApplicationDeclarationEntity,
                MfNamespace,
                MfProducer,
                DeployIntegrationEntity,
                DeployTargetEntity,
                DeployableAppEntity,
                DeploymentEntity,
                PortalDomainRevision,
                PortalDomainRequest,
                AuthIdentityDomainEntity,
                AuthRealmEntity,
                AuthRealmConnectionEntity,
                AuthConnectionEntity,
                AuthExternalIdentityEntity,
                ClientUserEntity,
                AuthApplicationEntity,
            ],
        });
        db = await createConnection({ ...config, name: randomUUID(), type: "better-sqlite3", database: ":memory:" } as any);
        registry = new ServiceRegistryService(
            db.getRepository(ServiceRegistryEntity),
            { emit: jest.fn().mockResolvedValue({ id: 1 }) } as any,
        );
        discovery = new ApplicationDiscoveryService(db.getRepository(ApplicationDeclarationEntity), registry);
        domains = new PortalDomainService(db.getRepository(PortalDomainRevision), registry);
        permissions = { findUserPermissionCodes: jest.fn(async () => heldPermissions) };
        audit = { log: jest.fn(async () => undefined) };
        governance = new ServiceGovernanceMcpService(permissions as any, registry, discovery, domains);
        mcp = new McpService(
            registryTools,
            audit as any,
            {
                verifyAccessToken: async () => ({
                    userId: currentUser.id,
                    credentialVersion: currentUser.credentialVersion,
                    clientId: "client-svc",
                    grantId: "grant-svc",
                    scopes: tokenScopes,
                }),
            } as any,
            {} as any,
            {} as any,
            {} as any,
            { validateUser: async () => currentUser } as any,
            {} as any,
            {} as any,
            {} as any,
            governance,
        );
    });

    afterEach(async () => {
        await db?.close();
        process.env = { ...env };
    });

    it("enforces read/write scopes, live business permissions, and super-admin gates", async () => {
        tokenScopes = ["platform:service:read"];
        const listed = await mcp.callTool("valid", "service_list", {}) as { items: any[] };
        expect(listed.items.filter(item => !item.builtin)).toEqual([]);
        await expect(mcp.callTool("valid", "service_upsert_manual", {
            key: "sub-zone", expectedRevision: 0, name: "Sub Zone", baseUrl: "http://127.0.0.1:9001",
            entryType: "zone", pathPattern: "/sub/*", portalVisibility: "mapped-only",
        })).rejects.toThrow("insufficient_scope");
        await expect(mcp.callTool("valid", "service_revoke_esmapp", {
            key: "notes", expectedServiceId: 1, expectedRevision: 1,
        })).rejects.toThrow("insufficient_scope");

        tokenScopes = ["platform:service:write"];
        heldPermissions = ["platform:service:read"];
        await expect(mcp.callTool("valid", "service_upsert_manual", {
            key: "sub-zone", expectedRevision: 0, name: "Sub Zone", baseUrl: "http://127.0.0.1:9001",
        })).rejects.toThrow("SERVICE_MANAGEMENT_ACCESS_DENIED");

        heldPermissions = ["platform:service:write"];
        await expect(mcp.callTool("valid", "service_approve_application", {
            key: "notes", expectedServiceId: 1, expectedRevision: 1, expectedSourceRevision: 1,
            expectedDeploymentAttempt: null, expectedFingerprint: "a".repeat(64), grants: [],
            esmAppEntries: ["admin"], trustEsmAppCode: true,
        })).rejects.toThrow("insufficient_scope");

        tokenScopes = [...SERVICE_SCOPES, SERVICE_ADMIN_SCOPE];
        currentUser = { id: "2", account: "ops", type: UserType.ORDINARY_USER, credentialVersion: 0 };
        await expect(mcp.callTool("valid", "service_approve_application", {
            key: "notes", expectedServiceId: 1, expectedRevision: 1, expectedSourceRevision: 1,
            expectedDeploymentAttempt: null, expectedFingerprint: "a".repeat(64), grants: [],
            esmAppEntries: ["admin"], trustEsmAppCode: true,
        })).rejects.toThrow("APPLICATION_ESMAPP_APPROVAL_REQUIRED");
        await expect(mcp.callTool("valid", "service_revoke_esmapp", {
            key: "notes", expectedServiceId: 1, expectedRevision: 1,
        })).rejects.toThrow("SERVICE_MANAGEMENT_ACCESS_DENIED");
        await expect(mcp.callTool("valid", "portal_domain_set_identity", {
            origin: mappedOrigin, expectedVersion: 1, identity: null,
        })).rejects.toThrow("SERVICE_MANAGEMENT_ACCESS_DENIED");
    });

    it("manages manual mapped-only zones, rejects adminEsmApp, and handles conflicts", async () => {
        await expect(mcp.callTool("valid", "service_upsert_manual", {
            key: "sub-zone", expectedRevision: 0, name: "Bad", baseUrl: "http://127.0.0.1:9001",
            adminEsmApp: { appId: "bad", deploymentId: "1", codeTrust: "first-party" },
        })).rejects.toThrow("输入契约校验失败");
        await expect(governance.execute("service_upsert_manual", {
            key: "sub-zone", expectedRevision: 0, name: "Bad", baseUrl: "http://127.0.0.1:9001",
            adminEsmApp: { appId: "bad", deploymentId: "1", codeTrust: "first-party" },
        }, currentUser, tokenScopes)).rejects.toThrow(BadRequestException);

        const created = await mcp.callTool("valid", "service_upsert_manual", {
            key: "sub-zone", expectedRevision: 0, name: "Sub Zone", baseUrl: "http://127.0.0.1:9001",
            enabled: true, entryType: "zone", pathPattern: "/sub/*", portalVisibility: "mapped-only",
            trustLevel: "first-party", grants: ["portal-domain:request"],
        }) as { id: number; configurationRevision: number; key: string };
        expect(created.key).toBe("sub-zone");

        const listed = await mcp.callTool("valid", "service_list", {}) as { items: any[] };
        expect(listed.items.filter(item => !item.builtin)).toEqual([expect.objectContaining({ key: "sub-zone", portalVisibility: "mapped-only" })]);

        await expect(mcp.callTool("valid", "service_upsert_manual", {
            key: "sub-zone", expectedServiceId: created.id, expectedRevision: created.configurationRevision + 5,
            name: "Stale", baseUrl: "http://127.0.0.1:9001",
        })).rejects.toThrow(ConflictException);

        const removed = await mcp.callTool("valid", "service_remove_manual", {
            key: "sub-zone", expectedServiceId: created.id, expectedRevision: created.configurationRevision,
        });
        expect(removed).toEqual({ key: "sub-zone", removed: true });
        expect((await mcp.callTool("valid", "service_list", {}) as { items: any[] }).items.filter(item => !item.builtin)).toEqual([]);
    });

    it("runs full portal domain lifecycle including pending request approval and site identity", async () => {
        const identityDomain = await db.getRepository(AuthIdentityDomainEntity).save({
            domainKey: "client-domain", name: "Client Domain", ownerScope: "system", enabled: true,
        });
        await db.getRepository(AuthApplicationEntity).save({
            applicationKey: "client-app", name: "Client App",
            sessionIssuerRef: "client-session", completionPolicyRef: "client-jit", enabled: true,
        });
        await db.getRepository(AuthRealmEntity).save({
            identityDomainId: identityDomain.identityDomainId, realmKey: "default-client",
            applicationKey: "client-app", name: "Default Client", enabled: true,
        });
        await mcp.callTool("valid", "service_upsert_manual", {
            key: "phase-zone", expectedRevision: 0, name: "Phase Zone", baseUrl: "http://127.0.0.1:9100",
            enabled: true, entryType: "zone", pathPattern: "/phase/*", portalVisibility: "mapped-only",
            trustLevel: "first-party", grants: ["portal-domain:request"],
        });

        const configuration = {
            origin: mappedOrigin,
            enabled: true,
            capabilities: ["assets", "site", "locale"],
            defaultApp: { kind: "page", path: "/", zoneKey: "phase-zone", targetPrefix: "/phase" },
            mounts: [],
        };
        await expect(mcp.callTool("valid", "portal_domain_publish", {
            expectedVersion: 0,
            configuration: { ...configuration, identity: { realmKey: "default-client", applicationKey: "client-app" } },
        })).rejects.toThrow("输入契约校验失败");

        const preview = await mcp.callTool("valid", "portal_domain_preview", { configuration }) as { origin: string };
        expect(preview.origin).toBe(mappedOrigin);

        const v1 = await mcp.callTool("valid", "portal_domain_publish", { expectedVersion: 0, configuration }) as { version: number };
        expect(v1.version).toBe(1);

        await expect(mcp.callTool("valid", "portal_domain_publish", { expectedVersion: 0, configuration }))
            .rejects.toThrow("PORTAL_VERSION_CHANGED");

        const pending = await domains.request({
            origin: mappedOrigin,
            expectedVersion: 1,
            mapping: { kind: "page", path: "/extra", zoneKey: "phase-zone", targetPrefix: "/phase" },
        }, "phase-zone");
        const v2 = await mcp.callTool("valid", "portal_domain_approve_request", { requestId: pending.id }) as { version: number };
        expect(v2.version).toBe(2);

        const v3 = await mcp.callTool("valid", "portal_domain_set_identity", {
            origin: mappedOrigin, expectedVersion: 2,
            identity: { realmKey: "default-client", applicationKey: "client-app" },
        }) as { version: number; configuration: { identity?: { realmKey: string } } };
        expect(v3.version).toBe(3);
        expect(v3.configuration.identity?.realmKey).toBe("default-client");

        const v4 = await mcp.callTool("valid", "portal_domain_set_identity", {
            origin: mappedOrigin, expectedVersion: 3, identity: null,
        }) as { version: number; configuration: { identity?: unknown } };
        expect(v4.version).toBe(4);
        expect(v4.configuration.identity).toBeUndefined();

        const v5 = await mcp.callTool("valid", "portal_domain_disable", { origin: mappedOrigin, expectedVersion: 4 }) as { version: number; configuration: { enabled: boolean } };
        expect(v5.version).toBe(5);
        expect(v5.configuration.enabled).toBe(false);

        const v6 = await mcp.callTool("valid", "portal_domain_rollback", { origin: mappedOrigin, expectedVersion: 5, version: 1 }) as { version: number; configuration: { enabled: boolean } };
        expect(v6.version).toBe(6);
        expect(v6.configuration.enabled).toBe(true);

        const listed = await mcp.callTool("valid", "portal_domain_list", {}) as { domains: any[]; pending: any[] };
        expect(listed.domains).toHaveLength(1);
        expect(listed.pending).toHaveLength(0);
        const history = await mcp.callTool("valid", "portal_domain_history", { origin: mappedOrigin }) as { revisions: any[] };
        expect(history.revisions).toHaveLength(6);

        const auditText = JSON.stringify(audit.log.mock.calls);
        expect(auditText).not.toContain("targetPrefix");
        expect(auditText).not.toContain("client-app");
    });

    it("normalizes colon-suffixed service errors and keeps audit payloads redacted", async () => {
        const failure = normalizeMcpFailure(new ConflictException("PORTAL_PATH_CONFLICT: /dup"), "service", "req-1");
        expect(failure).toMatchObject({ kind: "business", failureCode: "PORTAL_PATH_CONFLICT", httpStatus: 409, message: "PORTAL_PATH_CONFLICT" });
        const forbidden = normalizeMcpFailure(new ForbiddenException("APPLICATION_ESMAPP_APPROVAL_REQUIRED"), "service", "req-2");
        expect(forbidden).toMatchObject({ kind: "protocol", code: -32003, failureCode: "APPLICATION_ESMAPP_APPROVAL_REQUIRED", httpStatus: 403 });
        const bad = normalizeMcpFailure(new BadRequestException("PORTAL_PUBLIC_API_UNAVAILABLE: secret-canary"), "service", "req-3");
        expect(bad).toMatchObject({ kind: "protocol", code: -32602, failureCode: "PORTAL_PUBLIC_API_UNAVAILABLE", httpStatus: 400 });
        expect(JSON.stringify(bad)).not.toContain("secret-canary");
        const aliasConflict = normalizeMcpFailure(new ConflictException("PORTAL_ALIAS_CONFLICT: /dup"), "service", "req-4");
        expect(aliasConflict).toMatchObject({ kind: "business", failureCode: "PORTAL_ALIAS_CONFLICT", httpStatus: 409, message: "PORTAL_ALIAS_CONFLICT" });
        expect(JSON.stringify(aliasConflict)).not.toContain("/dup");
        const preferredConflict = normalizeMcpFailure(new ConflictException("PORTAL_PREFERRED_CONFLICT: shop"), "service", "req-5");
        expect(preferredConflict).toMatchObject({ kind: "business", failureCode: "PORTAL_PREFERRED_CONFLICT", httpStatus: 409, message: "PORTAL_PREFERRED_CONFLICT" });
        expect(JSON.stringify(preferredConflict)).not.toContain("shop");
        const zoneUnavailable = normalizeMcpFailure(new BadRequestException("PORTAL_ZONE_UNAVAILABLE: missing"), "service", "req-6");
        expect(zoneUnavailable).toMatchObject({ kind: "protocol", code: -32602, failureCode: "PORTAL_ZONE_UNAVAILABLE", httpStatus: 400, message: "PORTAL_ZONE_UNAVAILABLE" });
        expect(JSON.stringify(zoneUnavailable)).not.toContain("missing");

        await expect(mcp.callTool("valid", "service_register_application", {
            origin: "https://user:secret-canary@app.test",
        })).rejects.toThrow("输入契约校验失败");
        await expect(mcp.callTool("valid", "portal_domain_history", {
            origin: "https://user:secret-canary@app.test",
        })).rejects.toThrow("输入契约校验失败");
        expect(JSON.stringify(audit.log.mock.calls)).not.toContain("secret-canary");

        await mcp.callTool("valid", "portal_domain_preview", {
            configuration: {
                origin: mappedOrigin,
                defaultApp: null,
                protectedPaths: ["/canary-secret-path"],
            },
        });
        const lastAudit = audit.log.mock.calls[audit.log.mock.calls.length - 1][0];
        expect(lastAudit.service).toMatchObject({ origin: mappedOrigin, action: "portal_domain_preview" });
        expect(JSON.stringify(lastAudit)).not.toContain("canary-secret-path");
    });

    it("manages declared application lifecycle and wires ServiceOpsModule into McpModule", async () => {
        expect(Reflect.getMetadata("imports", McpModule)).toContain(ServiceOpsModule);
        expect(Reflect.getMetadata("providers", McpModule)).toContain(ServiceGovernanceMcpService);

        const manifest = {
            manifestVersion: 2,
            appKey: "phase-demo",
            name: "Phase Demo",
            entries: [{ id: "phase-page", type: "page", pathPattern: "/phase-demo/*" }],
            requests: [{ code: "portal-domain:request", reason: "Mount on mapped domain" }],
        };
        const server: Server = createServer((req, res) => {
            if (req.url !== "/.well-known/mosaic-manifest") {
                res.writeHead(404).end();
                return;
            }
            res.writeHead(200, { "Content-Type": "application/json", Connection: "close" }).end(JSON.stringify(manifest));
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        try {
            const registered = await mcp.callTool("valid", "service_register_application", { origin }) as any;
            expect(registered.key).toBe("phase-demo");
            const apps = await mcp.callTool("valid", "service_list_applications", {}) as { items: any[] };
            expect(apps.items.map(item => item.key)).toEqual(["phase-demo"]);
            const status = await mcp.callTool("valid", "service_get_application", { key: "phase-demo" }) as any;
            expect(status.state).toBe("pending");
            const approved = await mcp.callTool("valid", "service_approve_application", {
                key: "phase-demo",
                expectedServiceId: status.serviceId,
                expectedRevision: status.serviceRevision,
                expectedSourceRevision: status.sourceRevision,
                expectedDeploymentAttempt: status.deploymentAttempt,
                expectedFingerprint: status.candidate.integrationFingerprint,
                grants: ["portal-domain:request"],
            }) as any;
            expect(approved.state).toBe("active");
            expect(approved.activeGrants).toEqual(["portal-domain:request"]);
            const disabled = await mcp.callTool("valid", "service_set_application_enabled", {
                key: "phase-demo",
                expectedServiceId: approved.serviceId,
                expectedRevision: approved.serviceRevision,
                enabled: false,
            }) as any;
            expect(disabled.state).toBe("stopped");
            const removed = await mcp.callTool("valid", "service_remove_application", {
                key: "phase-demo",
                expectedServiceId: disabled.serviceId,
                expectedRevision: disabled.serviceRevision,
                expectedSourceRevision: disabled.sourceRevision,
            });
            expect(removed).toEqual({ key: "phase-demo", removed: true });
        } finally {
            await new Promise<void>(resolve => server.close(() => resolve()));
        }
    });
});
