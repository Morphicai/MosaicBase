import "../providers/__tests__/federation-test-runtime";
import "reflect-metadata";
import axios from "axios";
import cookieParser from "cookie-parser";
import { ConfigService } from "@nestjs/config";
import { INestApplication } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import { MemoryCacheService } from "@mosaic-base/cache-contract";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { createPublicKey, createSign, generateKeyPairSync, KeyObject } from "crypto";
import { createServer, Server } from "http";
import request from "supertest";
import { Connection, createConnection } from "typeorm";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { AuthProviderController } from "../auth-provider.controller";
import { AdminInvitationController } from "../admin-invitation.controller";
import { AdminInvitationService } from "../admin-invitation.service";
import { AdminIdentityLinkService } from "../admin-identity-link.service";
import { AdminSsoCompletionService } from "../admin-sso-completion.service";
import { AuthStateStoreService } from "../auth-state-store.service";
import { ClientIdentityDirectoryService } from "../client-identity-directory.service";
import { ClientSessionService } from "../client-session.service";
import { LoginProtectionService } from "../../user/login-protection.service";
import { AdminAuthIdentityEntity } from "../entities/admin-auth-identity.entity";
import { AdminInvitationEntity } from "../entities/admin-invitation.entity";
import { AuthAccountIdentifierEntity } from "../entities/auth-account-identifier.entity";
import { AuthApplicationEntity } from "../entities/auth-application.entity";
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
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";
import { UserEntity } from "../../user/user.entity";
import { LocalPasswordEnrollmentService } from "../providers/local-password-enrollment.service";
import { AuthProviderRegistry } from "../providers/auth-provider-registry.service";
import { AuthProviderRuntimeService } from "../providers/auth-provider-runtime.service";
import { GenericOidcProvider } from "../providers/generic-oidc.provider";
import { JwksResolver } from "../providers/jwt-verifier";
import { AuthSsoDiscoveryService } from "../auth-sso-discovery.service";
import { AuthProviderSourceService } from "../auth-provider-source.service";

const ISSUER = "https://idp.invitation.test";

function signedIdToken(key: KeyObject, claims: Record<string, unknown>): string {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    claims = { iat: Math.floor(Date.now() / 1000), ...claims };
    const payload = `${encode({ alg: "RS256", typ: "JWT", kid: "fixture" })}.${encode(claims)}`;
    const signer = createSign("RSA-SHA256");
    signer.update(payload);
    signer.end();
    return `${payload}.${signer.sign(key).toString("base64url")}`;
}

/**
 * 邀请制开通的全链验收(变更 invitation-based-account-onboarding,任务 6.1):
 * 真实 HTTP 控制器 + 真实统一链 begin/callback + 真实 SQLite 事务 + 夹具 OIDC IdP。
 * 邮箱验证码与邀请邮件由捕获式假发送器提供;钉死后的会话签发桩掉(既有规格覆盖)。
 */
describe("Admin invitation onboarding E2E (HTTP → SQLite → fixture IdP)", () => {
    let database: Connection;
    let app: INestApplication;
    let upstream: Server;
    let upstreamPort: number;
    let invitations: AdminInvitationService;
    let logs: any[];
    let sentInvitations: Array<{ to: string; acceptUrl: string }>;
    let sentCodes: Array<{ to: string; code: string }>;
    const tokens = new Map<string, string>();
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const publicJwk = createPublicKey(privateKey).export({ format: "jwk" }) as Record<string, unknown>;

    beforeAll(async () => {
        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";
        upstream = createServer((incoming, outgoing) => {
            outgoing.setHeader("content-type", "application/json");
            if (incoming.url === "/jwks") {
                outgoing.end(JSON.stringify({ keys: [{ ...publicJwk, kid: "fixture", alg: "RS256", use: "sig" }] }));
                return;
            }
            if (incoming.url === "/token") {
                const chunks: Buffer[] = [];
                incoming.on("data", (chunk) => chunks.push(chunk));
                incoming.on("end", () => {
                    const code = new URLSearchParams(Buffer.concat(chunks).toString()).get("code") || "";
                    outgoing.end(JSON.stringify({ access_token: "fixture-access", token_type: "Bearer", id_token: tokens.get(code) || "invalid" }));
                });
                return;
            }
            outgoing.statusCode = 404;
            outgoing.end(JSON.stringify({ error: "not_found" }));
        });
        await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
        upstreamPort = (upstream.address() as any).port;
        const originalGet = axios.get.bind(axios);
        jest.spyOn(axios, "get").mockImplementation((url: any, options?: any) => {
            if (url === `${ISSUER}/.well-known/openid-configuration`) return Promise.resolve({ data: {
                issuer: ISSUER,
                authorization_endpoint: `http://127.0.0.1:${upstreamPort}/authorize`,
                token_endpoint: `http://127.0.0.1:${upstreamPort}/token`,
                jwks_uri: `http://127.0.0.1:${upstreamPort}/jwks`,
            } } as any);
            return originalGet(url, options);
        });

        database = await createConnection({
            ...createDatabaseConfig({ entities: [
                ClientUserEntity, AuthIdentityDomainEntity, AuthRealmEntity, AuthConnectionEntity,
                AuthRealmConnectionEntity, AuthExternalIdentityEntity, AuthCanonicalIdentityEntity,
                AuthAccountIdentifierEntity, AuthIdentifierAuditEntity, AuthLocalCredentialEntity,
                AuthTransactionEntity, AuthApplicationEntity, AuthSessionEntity, AuthProviderIntegrationEntity,
                AdminAuthIdentityEntity, AdminInvitationEntity, UserEntity,
            ] }),
            name: `admin-invitation-e2e-${Date.now()}`,
        } as never);
        const domains = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domains.save(domains.create({ domainKey: "fixture", name: "Fixture", enabled: true,
            linkPolicy: { version: 1, trustedEmailSources: ["oidc-domain-email"], autoLinkEmailSources: [], trustedPhoneSources: [], unverifiedEmailAction: "pending" } }));
        const apps = database.getRepository(AuthApplicationEntity);
        await apps.save(apps.create({ applicationKey: "client-app", name: "站点", sessionIssuerRef: "client-session", completionPolicyRef: "client-jit", enabled: true } as never));
        await apps.save(apps.create({ applicationKey: "admin-app", name: "管理后台", sessionIssuerRef: "admin-ticket", completionPolicyRef: "admin-prebind", enabled: true } as never));
        const realms = database.getRepository(AuthRealmEntity);
        await realms.save(realms.create({ realmKey: "app", identityDomainId: String(domain.identityDomainId), name: "Fixture", enabled: true, publicConfig: { completionRedirectUri: "/after-login" } }));
        const consoleRealm = await realms.save(realms.create({ realmKey: "console", identityDomainId: String(domain.identityDomainId), name: "Console", enabled: true, applicationKey: "admin-app", publicConfig: { completionRedirectUri: "http://localhost:8090/sso/callback" } }));
        const connections = database.getRepository(AuthConnectionEntity);
        const corp = await connections.save(connections.create({
            connectionKey: "corp-idp", displayName: "corp-idp", driverKey: "generic-oidc", methodKind: "federated", enabled: true,
            credentialRef: "fixture-corp-idp",
            publicConfig: { issuer: ISSUER, scope: "openid profile email", clientId: "fixture-client", redirectUri: "http://127.0.0.1:8084/api/auth/callback", loginDomains: ["corp.test"] },
        }));
        const bindings = database.getRepository(AuthRealmConnectionEntity);
        await bindings.save(bindings.create({ realmId: String(consoleRealm.realmId), connectionId: String(corp.connectionId), enabled: true, isDefault: true, displayOrder: 0 }));

        const config = { get: (key: string, fallback?: unknown) => key === "AUTH_IDENTIFIER_LOOKUP_KEY"
            ? Buffer.alloc(32, 7).toString("base64")
            : key === "CLIENT_USER_JWT_SECRET" ? "fixture-platform-session-secret"
                : key === "SITE_DOMAIN" ? "http://localhost:8090" : fallback } as ConfigService;
        const state = new AuthStateStoreService(new MemoryCacheService());
        logs = [];
        sentInvitations = [];
        sentCodes = [];
        const operationLogs = { createLog: async (entry: any) => { logs.push(entry); return null; } };
        const linkService = new AdminIdentityLinkService(
            database.getRepository(AdminAuthIdentityEntity), database.getRepository(UserEntity), database.getRepository(AuthConnectionEntity), operationLogs as any);
        invitations = new AdminInvitationService(
            database.getRepository(AdminInvitationEntity), database.getRepository(AdminAuthIdentityEntity),
            database.getRepository(UserEntity), database.getRepository(AuthConnectionEntity),
            config, state, linkService,
            { isInvitationReady: () => true, sendInvitation: async (input: any) => { sentInvitations.push(input); } },
            { isReady: () => true, send: async (input: any) => { sentCodes.push(input); } } as any,
            operationLogs as any,
            { current: async () => ({ mode: "legacy" }) } as never,
        );
        const sessions = new ClientSessionService(database.getRepository(AuthSessionEntity), realms, bindings, domains,
            connections, new JwtService({ secret: "fixture-platform-session-secret" }), config, state, { verify: async () => true } as any);
        const directory = new ClientIdentityDirectoryService(database.getRepository(AuthExternalIdentityEntity), domains,
            connections, database.getRepository(ClientUserEntity), config, { verify: async () => true } as any);
        const registry = new AuthProviderRegistry();
        registry.initialize([new GenericOidcProvider(new JwksResolver())]);
        const sources = new AuthProviderSourceService(connections, { findOne: async () => null } as any, { resolve: async () => ({ clientSecret: "fixture-secret" }) } as any);
        const adminSessions = { create: jest.fn(async () => ({ accessToken: "Bearer admin-fixture", session: { purpose: "normal", expiresAt: Date.now() + 3600_000 } })) };
        const completion = new AdminSsoCompletionService(
            database.getRepository(AdminAuthIdentityEntity), database.getRepository(UserEntity), database.getRepository(AuthIdentityDomainEntity),
            state, adminSessions as any, invitations, operationLogs as any);
        const runtime = new AuthProviderRuntimeService(connections, realms, bindings, database.getRepository(AuthTransactionEntity),
            registry, state, { resolve: async () => ({ clientSecret: "fixture-secret" }) } as any, directory, sessions, sources, completion);
        const module = await Test.createTestingModule({
            controllers: [AuthProviderController, AdminInvitationController],
            providers: [
                { provide: AuthProviderRuntimeService, useValue: runtime },
                { provide: AdminInvitationService, useValue: invitations },
                { provide: LocalPasswordEnrollmentService, useValue: new LocalPasswordEnrollmentService(
                    connections, realms, bindings, domains, database.getRepository(AuthExternalIdentityEntity),
                    database.getRepository(AuthAccountIdentifierEntity), database.getRepository(AuthLocalCredentialEntity),
                    database.getRepository(ClientUserEntity), sessions, config) },
                { provide: ClientSessionService, useValue: sessions },
                { provide: ConfigService, useValue: config },
                { provide: AuthSsoDiscoveryService, useValue: { discover: async () => ({ mode: "default" }) } },
                { provide: LoginProtectionService, useValue: { beforeSsoDiscover: async () => 0, beforeAdminSsoBegin: async () => 0 } },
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
        await new Promise<void>((resolve) => upstream.close(() => resolve()));
        jest.restoreAllMocks();
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    async function ssoRoundTrip(code: string, email: string) {
        const started = await request(app.getHttpServer()).post("/api/auth/realms/console/begin")
            .send({ connectionKey: "corp-idp", applicationKey: "admin-app" });
        expect(started.status).toBe(200); // begin 为 @HttpCode(200) 的统一链端点
        const url = new URL(started.body.data.authorizationUrl);
        tokens.set(code, signedIdToken(privateKey, {
            iss: ISSUER, aud: "fixture-client", sub: `sub-${code}`, nonce: url.searchParams.get("nonce"),
            exp: Math.floor(Date.now() / 1000) + 300, email,
        }));
        return request(app.getHttpServer()).get("/api/auth/callback").query({ state: url.searchParams.get("state"), code });
    }

    it("invitation → email code → SSO first login pins sub → admin session ticket (full loop)", async () => {
        await invitations.create({ email: "bob@corp.test", newAccount: { account: "bob-admin" }, connectionKey: "corp-idp" }, "u1");
        const token = sentInvitations[0].acceptUrl.split("/invite/")[1];

        // 受邀人公开闭环:形态 → 验证码 → 验证通过
        const shape = await request(app.getHttpServer()).get(`/api/auth/invitations/${token}`);
        expect(shape.status).toBe(200);
        expect(shape.body.data).toMatchObject({
            maskedEmail: "b***@corp.test", activationPath: "sso", emailVerified: false,
            begin: { realmKey: "console", connectionKey: "corp-idp", applicationKey: "admin-app" },
        });
        await request(app.getHttpServer()).post(`/api/auth/invitations/${token}/begin-verify`).send({}).expect(200);
        const confirm = await request(app.getHttpServer()).post(`/api/auth/invitations/${token}/confirm-verify`).send({ code: sentCodes[0].code });
        expect(confirm.status).toBe(200);
        expect(confirm.body.data).toEqual({ verified: true });

        // SSO 首登:回调钉死 sub → 签发一次性票据
        const callback = await ssoRoundTrip("invite-ok", "bob@corp.test");
        expect(callback.status).toBe(302);
        expect(callback.headers.location).toMatch(/^http:\/\/localhost:8090\/sso\/callback\?admin_sso_ticket=[A-Za-z0-9_-]{43}$/);

        const link = await database.getRepository(AdminAuthIdentityEntity).findOne({ where: { issuer: ISSUER, subject: "sub-invite-ok" } });
        expect(link).toMatchObject({ status: "linked" });
        const user = await database.getRepository(UserEntity).findOne({ where: { account: "bob-admin" } });
        expect(user).toMatchObject({ account: "bob-admin", email: "bob@corp.test" });
        expect(String(link!.userId)).toBe(String(user!.id));
        const row = await database.getRepository(AdminInvitationEntity).find();
        expect(row[0]).toMatchObject({ status: "accepted" });
        expect(logs.map((entry) => entry.action)).toEqual(expect.arrayContaining(["admin_invitation_created", "admin_invitation_accepted_sso", "admin_sso_login"]));

        // 幂等:同一 sub 再次登录走既有链接,不再消费邀请
        const again = await ssoRoundTrip("invite-ok", "bob@corp.test"); // 同一 sub 二次登录(夹具 code 可重复换 token,nonce 每次新生成)
        expect(again.status).toBe(302);
        expect(again.headers.location).toContain("admin_sso_ticket=");
    });

    it("strict email mismatch: IdP email differs from invited email → denied, no link, mismatch audit", async () => {
        await invitations.create({ email: "carol@corp.test", newAccount: { account: "carol-admin" }, connectionKey: "corp-idp" }, "u1");
        const token = sentInvitations[1].acceptUrl.split("/invite/")[1];
        await request(app.getHttpServer()).post(`/api/auth/invitations/${token}/begin-verify`).send({}).expect(200);
        await request(app.getHttpServer()).post(`/api/auth/invitations/${token}/confirm-verify`).send({ code: sentCodes[1].code }).expect(200);

        const callback = await ssoRoundTrip("invite-mismatch", "robert@corp.test");
        expect(callback.status).toBe(403);
        expect(await database.getRepository(AdminAuthIdentityEntity).count({ where: { subject: "sub-invite-mismatch" } as never })).toBe(0);
        expect(await database.getRepository(UserEntity).count({ where: { account: "carol-admin" } as never })).toBe(0);
        const audit = logs.find((entry) => entry.action === "admin_invitation_claim_mismatch");
        expect(audit).toBeTruthy();
        expect(JSON.stringify(audit)).not.toContain("robert@corp.test");
        expect(JSON.stringify(audit)).not.toContain("carol@corp.test");
    });

    it("claim requires prior email code verification: SSO alone cannot claim a fresh invitation", async () => {
        await invitations.create({ email: "dave@corp.test", newAccount: { account: "dave-admin" }, connectionKey: "corp-idp" }, "u1");
        // 不做邮箱验证码验证,直接 SSO
        const callback = await ssoRoundTrip("invite-noverify", "dave@corp.test");
        expect(callback.status).toBe(403);
        expect(await database.getRepository(AdminAuthIdentityEntity).count({ where: { subject: "sub-invite-noverify" } as never })).toBe(0);
    });

    it("public endpoints reject invalid tokens with a uniform 404 (anti-enumeration)", async () => {
        const random = "A".repeat(43);
        const missing = await request(app.getHttpServer()).get(`/api/auth/invitations/${random}`);
        expect(missing.status).toBe(404);
        const malformed = await request(app.getHttpServer()).get("/api/auth/invitations/short");
        expect(malformed.status).toBe(404);
        expect(missing.body.message).toBe(malformed.body.message ?? missing.body.message);
    });
});
