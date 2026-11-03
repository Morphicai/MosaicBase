import "reflect-metadata";
import cookieParser from "cookie-parser";
import { ConfigService } from "@nestjs/config";
import { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { MemoryCacheService } from "@mosaic-base/cache-contract";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import request from "supertest";
import { Connection, createConnection } from "typeorm";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { AuthProviderController } from "../auth-provider.controller";
import { AuthSsoDiscoveryService } from "../auth-sso-discovery.service";
import { LoginProtectionService } from "../../user/login-protection.service";
import { AuthProviderRuntimeService } from "../providers/auth-provider-runtime.service";
import { LocalPasswordEnrollmentService } from "../providers/local-password-enrollment.service";
import { ClientSessionService } from "../client-session.service";
import { ATOMIC_CACHE_SERVICE } from "../../cache/cache.constants";
import { AuthAccountIdentifierEntity } from "../entities/auth-account-identifier.entity";
import { AuthCanonicalIdentityEntity } from "../entities/auth-canonical-identity.entity";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentifierAuditEntity } from "../entities/auth-identifier-audit.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthLocalCredentialEntity } from "../entities/auth-local-credential.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthSessionEntity } from "../entities/auth-session.entity";
import { AuthTransactionEntity } from "../entities/auth-transaction.entity";
import { AuthApplicationEntity } from "../entities/auth-application.entity";
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";

/**
 * 发现端点 HTTP → SQLite 验收:真实 Nest 控制器、真实发现服务与限流、真实
 * SQLite 目录数据;只有 ClientUser 等会话路径被 useValue 旁路(本端点不涉及)。
 */
describe("POST /api/auth/discover HTTP → SQLite acceptance", () => {
    let database: Connection;
    let app: INestApplication;

    beforeAll(async () => {
        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";
        database = await createConnection({
            ...createDatabaseConfig({ entities: [
                ClientUserEntity, AuthIdentityDomainEntity, AuthRealmEntity, AuthConnectionEntity,
                AuthRealmConnectionEntity, AuthExternalIdentityEntity, AuthCanonicalIdentityEntity,
                AuthAccountIdentifierEntity, AuthIdentifierAuditEntity, AuthLocalCredentialEntity,
                AuthTransactionEntity, AuthApplicationEntity, AuthSessionEntity, AuthProviderIntegrationEntity,
            ] }),
            name: `sso-discovery-${Date.now()}`,
        } as never);
        const domain = await database.getRepository(AuthIdentityDomainEntity).save(
            database.getRepository(AuthIdentityDomainEntity).create({ domainKey: "fixture", name: "Fixture", enabled: true }));
        const realms = database.getRepository(AuthRealmEntity);
        const realm = (realmKey: string, extra: Record<string, unknown> = {}) =>
            realms.save(realms.create({ realmKey, identityDomainId: String(domain.identityDomainId), name: realmKey, enabled: true, ...extra }));
        const appRealm = await realm("app");
        const altRealm = await realm("app-alt");
        const consoleRealm = await realm("console", { applicationKey: "admin-app" });
        const deadRealm = await realm("dead", { enabled: false });
        const connections = database.getRepository(AuthConnectionEntity);
        const oidc = (connectionKey: string, loginDomains: string[], extra: Record<string, unknown> = {}) => {
            const { ssoEnforced, ...entity } = extra;
            return connections.save(connections.create({ connectionKey, displayName: connectionKey, driverKey: "generic-oidc", methodKind: "federated",
                enabled: true, publicConfig: { issuer: "https://idp.example.com", clientId: "c", redirectUri: "https://app.example/api/auth/callback", loginDomains,
                    ...(ssoEnforced !== undefined ? { ssoEnforced } : {}) }, ...entity }));
        };
        const corp = await oidc("corp-idp", ["corp.com"], { ssoEnforced: true });
        const open = await oidc("open-idp", ["open.example"]);
        const adminIdp = await oidc("admin-idp", ["admin-only.example"], { applicationKey: "admin-app" });
        const paused = await oidc("paused-idp", ["off.example"], { enabled: false });
        const ghost = await oidc("ghost-idp", ["orphan.example"]);
        const bindings = database.getRepository(AuthRealmConnectionEntity);
        const bind = (realmId: string, connectionId: string, extra: Record<string, unknown> = {}) =>
            bindings.save(bindings.create({ realmId, connectionId, enabled: true, isDefault: false, displayOrder: 0, ...extra }));
        await bind(String(appRealm.realmId), String(corp.connectionId), { isDefault: true });
        await bind(String(altRealm.realmId), String(corp.connectionId));
        await bind(String(deadRealm.realmId), String(corp.connectionId));
        await bind(String(altRealm.realmId), String(open.connectionId));
        await bind(String(consoleRealm.realmId), String(adminIdp.connectionId));
        await bind(String(appRealm.realmId), String(paused.connectionId));
        void ghost;

        const state = new MemoryCacheService();
        const config = { get: (_key: string, fallback?: unknown) => fallback } as ConfigService;
        const module = await Test.createTestingModule({
            controllers: [AuthProviderController],
            providers: [
                { provide: AuthProviderRuntimeService, useValue: {} },
                { provide: LocalPasswordEnrollmentService, useValue: {} },
                { provide: ClientSessionService, useValue: {} },
                { provide: ConfigService, useValue: config },
                { provide: ATOMIC_CACHE_SERVICE, useValue: state },
                { provide: AuthSsoDiscoveryService, useValue: new AuthSsoDiscoveryService(
                    database.getRepository(AuthConnectionEntity), database.getRepository(AuthRealmEntity),
                    database.getRepository(AuthRealmConnectionEntity), database.getRepository(AuthProviderIntegrationEntity), state) },
                { provide: LoginProtectionService, useValue: new LoginProtectionService(state, config) },
            ],
        }).compile();
        app = module.createNestApplication();
        app.setGlobalPrefix("api");
        app.use(cookieParser());
        await app.init();
    });

    afterAll(async () => {
        await app?.close();
        await database?.close();
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    const discover = (identifier: string) => request(app.getHttpServer()).post("/api/auth/discover").send({ identifier });

    it("routes a configured enterprise domain to its realm and connection with the enforcement flag", async () => {
        const response = await discover("alice@corp.com").expect(200);
        expect(response.headers["cache-control"]).toContain("no-store");
        expect(response.body.data).toEqual({ mode: "sso", realmKey: "app", connectionKey: "corp-idp", displayName: "corp-idp", enforced: true });
        const upper = await discover("BOB@CORP.COM");
        expect(upper.body.data).toEqual(response.body.data);
    });

    it("answers byte-identically for any local part, never leaking account existence", async () => {
        // 信封天然带 systime/requestId 等易变字段;账号存在性信号只能来自路由负载本身。
        const known = await discover("definitely-registered-user@corp.com");
        const unknown = await discover("nobody-by-this-name@corp.com");
        expect(JSON.stringify(known.body.data)).toBe(JSON.stringify(unknown.body.data));
    });

    it("routes non-enforced domains as a hint and unknown or malformed identifiers as default", async () => {
        await expect((await discover("user@open.example")).body.data).toEqual({ mode: "sso", realmKey: "app-alt", connectionKey: "open-idp", displayName: "open-idp", enforced: false });
        for (const identifier of ["user@unknown.example", "not-an-email", "a@localhost", "", "a@corp.com.evil.com"]) {
            await expect((await discover(identifier)).body.data).toEqual({ mode: "default" });
        }
    });

    it("never routes admin-domain, disabled or unbound connections", async () => {
        for (const identifier of ["a@admin-only.example", "a@off.example", "a@orphan.example"]) {
            await expect((await discover(identifier)).body.data).toEqual({ mode: "default" });
        }
    });

    it("rate-limits anonymous discovery per peer address", async () => {
        const responses: request.Response[] = [];
        for (let index = 0; index < 55; index++) responses.push(await discover(`probe-${index}@unknown.example`));
        expect(responses[5].body.code).toBe(200);
        const limited = responses[54];
        expect(limited.body.code).toBe(200006);
        expect(limited.body.data.protection.retryAfterSeconds).toBeGreaterThan(0);
    });
});
