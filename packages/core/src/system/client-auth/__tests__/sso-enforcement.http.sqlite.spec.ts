import { AuthProviderSourceService } from "../auth-provider-source.service";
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
import { AuthStateStoreService } from "../auth-state-store.service";
import { ClientIdentityDirectoryService } from "../client-identity-directory.service";
import { ClientSessionService } from "../client-session.service";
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
import { LocalPasswordEnrollmentService } from "../providers/local-password-enrollment.service";
import { AuthProviderRegistry } from "../providers/auth-provider-registry.service";
import { AuthProviderRuntimeService } from "../providers/auth-provider-runtime.service";
import { GenericOidcProvider } from "../providers/generic-oidc.provider";
import { JwksResolver } from "../providers/jwt-verifier";
import { AuthSsoDiscoveryService } from "../auth-sso-discovery.service";
import { LoginProtectionService } from "../../user/login-protection.service";

const ISSUER = "https://idp.example.test";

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
 * 租户强制 SSO 的端到端验收:真实 Runtime + 真实统一链 + 真实目录判定。
 * corp-idp 声明 enforced 域名 corp.com(签发声明域名的邮箱证明);
 * hint-idp 同样声明 corp.com 但不强制(路由提示);plain-idp 不声明任何域名。
 * id_token 不带 email_verified(模拟 Entra ID)——声明域名的证明链不以它为门槛。
 */
describe("Enforced SSO HTTP → SQLite acceptance", () => {
    let database: Connection;
    let app: INestApplication;
    let upstream: Server;
    let upstreamPort: number;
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
            ] }),
            name: `sso-enforcement-${Date.now()}`,
        } as never);
        const domains = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domains.save(domains.create({ domainKey: "fixture", name: "Fixture", enabled: true,
            linkPolicy: { version: 1, trustedEmailSources: ["google-id-token", "oidc-domain-email"],
                autoLinkEmailSources: ["google-id-token", "oidc-domain-email"], trustedPhoneSources: [], unverifiedEmailAction: "independent" } }));
        // 应用行(D4/D9):完成策略按应用行分发,未知归属 fail-closed 拒绝(review M2)——
        // 夹具必须给出注册应用行,不能再依赖旧的回落 client-jit。
        const apps = database.getRepository(AuthApplicationEntity);
        await apps.save(apps.create({ applicationKey: "client-app", name: "站点", sessionIssuerRef: "client-session", completionPolicyRef: "client-jit", enabled: true } as never));
        await apps.save(apps.create({ applicationKey: "admin-app", name: "管理后台", sessionIssuerRef: "admin-ticket", completionPolicyRef: "admin-prebind", enabled: true } as never));
        await apps.save(apps.create({ applicationKey: "partner-app", name: "Partner", sessionIssuerRef: "client-session", completionPolicyRef: "client-jit", enabled: true } as never));
        const realms = database.getRepository(AuthRealmEntity);
        const realm = await realms.save(realms.create({ realmKey: "app", identityDomainId: String(domain.identityDomainId),
            name: "Fixture", enabled: true, publicConfig: { completionRedirectUri: "/after-login" } }));
        const connections = database.getRepository(AuthConnectionEntity);
        const bindings = database.getRepository(AuthRealmConnectionEntity);
        const oidc = (connectionKey: string, publicConfig: Record<string, unknown>) => connections.save(connections.create({
            connectionKey, displayName: connectionKey, driverKey: "generic-oidc", methodKind: "federated", enabled: true,
            credentialRef: `fixture-${connectionKey}`, publicConfig }));
        const base = { issuer: ISSUER, scope: "openid profile email", clientId: "fixture-client", redirectUri: "http://127.0.0.1:8084/api/auth/callback" };
        const corp = await oidc("corp-idp", { ...base, loginDomains: ["corp.com"], ssoEnforced: true });
        const hint = await oidc("hint-idp", { ...base, loginDomains: ["corp.com"] });
        const plain = await oidc("plain-idp", { ...base });
        for (const [index, connection] of [corp, hint, plain].entries()) {
            await bindings.save(bindings.create({ realmId: String(realm.realmId), connectionId: String(connection.connectionId), enabled: true, isDefault: index === 0, displayOrder: index }));
        }

        const config = { get: (key: string, fallback?: unknown) => key === "AUTH_IDENTIFIER_LOOKUP_KEY"
            ? Buffer.alloc(32, 7).toString("base64") : key === "CLIENT_USER_JWT_SECRET"
                ? "fixture-platform-session-secret" : fallback } as ConfigService;
        const state = new AuthStateStoreService(new MemoryCacheService());
        const sessions = new ClientSessionService(database.getRepository(AuthSessionEntity), realms, bindings, domains,
            connections, new JwtService({ secret: "fixture-platform-session-secret" }), config, state, { verify: async () => true } as any);
        const directory = new ClientIdentityDirectoryService(database.getRepository(AuthExternalIdentityEntity), domains,
            connections, database.getRepository(ClientUserEntity), config, { verify: async () => true } as any);
        const registry = new AuthProviderRegistry();
        registry.initialize([new GenericOidcProvider(new JwksResolver())]);
        const sources = new AuthProviderSourceService(connections, { findOne: async () => null } as any, { resolve: async () => ({ clientSecret: "fixture-secret" }) } as any);
        const runtime = new AuthProviderRuntimeService(connections, realms, bindings, database.getRepository(AuthTransactionEntity),
            registry, state, { resolve: async () => ({ clientSecret: "fixture-secret" }) } as any, directory, sessions, sources, { establishSession: jest.fn() } as any);
        const module = await Test.createTestingModule({
            controllers: [AuthProviderController],
            providers: [
                { provide: AuthProviderRuntimeService, useValue: runtime },
                { provide: LocalPasswordEnrollmentService, useValue: new LocalPasswordEnrollmentService(
                    connections, realms, bindings, domains, database.getRepository(AuthExternalIdentityEntity),
                    database.getRepository(AuthAccountIdentifierEntity), database.getRepository(AuthLocalCredentialEntity),
                    database.getRepository(ClientUserEntity), sessions, config) },
                { provide: ClientSessionService, useValue: sessions },
                { provide: ConfigService, useValue: config },
                { provide: AuthSsoDiscoveryService, useValue: { discover: async () => ({ mode: "default" }) } },
                { provide: LoginProtectionService, useValue: { beforeSsoDiscover: async () => 0 } },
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

    async function signIn(connectionKey: string, code: string, email: string, options?: { realmKey?: string; applicationKey?: string }) {
        const realmKey = options?.realmKey ?? "app";
        const started = await request(app.getHttpServer()).post(`/api/auth/realms/${realmKey}/begin`)
            .send({ connectionKey, ...(options?.applicationKey ? { applicationKey: options.applicationKey } : {}) });
        if (started.status !== 200) throw new Error(`begin ${connectionKey} failed: ${JSON.stringify(started.body)}`);
        const url = new URL(started.body.data.authorizationUrl);
        tokens.set(code, signedIdToken(privateKey, {
            iss: ISSUER, aud: "fixture-client", sub: `sub-${code}`, nonce: url.searchParams.get("nonce"),
            exp: Math.floor(Date.now() / 1000) + 300, email,
        }));
        return request(app.getHttpServer()).get("/api/auth/callback").query({ state: url.searchParams.get("state"), code });
    }

    it("allows the enforcing connection to sign in with its enforced-domain email and binds it", async () => {
        const response = await signIn("corp-idp", "corp-ok", "alice@corp.com");
        expect(response.status).toBe(302);
        expect(response.headers.location).toBe("/after-login");
        expect(String(response.headers["set-cookie"])).toContain("clientAccessToken=");
        expect(await database.getRepository(ClientUserEntity).count()).toBe(1);
        // 声明域名的邮箱证明被采信:企业邮箱绑定到该企业账号
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(1);
    });

    it("rejects the same email through another declaring connection with ssoRequired and no session", async () => {
        const response = await signIn("hint-idp", "hint-bypass", "alice@corp.com");
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({ code: "ssoRequired" });
        expect(response.headers["set-cookie"]).toBeUndefined();
        // 绕行被拒不产生新账号、不移动邮箱绑定
        expect(await database.getRepository(ClientUserEntity).count()).toBe(1);
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(1);
    });

    it("signs in a non-enforced email through an ordinary connection", async () => {
        const response = await signIn("plain-idp", "plain-ok", "bob@example.com");
        expect(response.status).toBe(302);
        expect(String(response.headers["set-cookie"])).toContain("clientAccessToken=");
        expect(await database.getRepository(ClientUserEntity).count()).toBe(2);
    });

    it("creates an independent account without a verified proof when the IdP declares no domain", async () => {
        // 信任边界:不声明域名的 IdP 不签发邮箱证明;登录可完成,但企业邮箱不会被绑定,
        // 该账号也无法经验证码换绑企业邮箱(claim 路径在账户标识面拦截)。
        const response = await signIn("plain-idp", "plain-corp", "alice@corp.com");
        expect(response.status).toBe(302);
        expect(await database.getRepository(ClientUserEntity).count()).toBe(3);
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(1);
    });

    it("keeps unverified-proof sign-ins independent while enforced domains stay locked (D10 identity-level)", async () => {
        // D10(review H1 裁定):enforced 是标识级约束、全局生效——账号目录跨应用共享,
        // 判定取任意应用的已发布声明并集。但约束只作用于已验证标识路径:plain-idp 不声明
        // 域名,不签发邮箱证明,alice/carol 类邮箱建立的是独立账号(不绑定企业邮箱),
        // 因此照常放行;一旦走已验证证明/绑定路径,非声明方一律 ssoRequired。
        const connections = database.getRepository(AuthConnectionEntity);
        const adminMethod: any = await connections.save(connections.create({
            connectionKey: "admin-corp-idp", displayName: "admin-corp-idp", driverKey: "generic-oidc", methodKind: "federated",
            enabled: true, credentialRef: "fixture-admin-corp",
            publicConfig: { issuer: ISSUER, scope: "openid profile email", clientId: "fixture-client", redirectUri: "http://127.0.0.1:8084/api/auth/callback", loginDomains: ["corp.com"], ssoEnforced: true },
        } as never));
        const realms = database.getRepository(AuthRealmEntity);
        const domains = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domains.findOneOrFail({ where: {} });
        const consoleRealm: any = await realms.save(realms.create({ realmKey: "console", identityDomainId: String(domain.identityDomainId),
            name: "Console", enabled: true, applicationKey: "admin-app", publicConfig: { completionRedirectUri: "http://localhost:8090/sso/callback" } } as never));
        await database.getRepository(AuthRealmConnectionEntity).save(database.getRepository(AuthRealmConnectionEntity).create({
            realmId: String(consoleRealm.realmId), connectionId: String(adminMethod.connectionId), enabled: true, isDefault: true, displayOrder: 0,
        } as never));
        const before = await database.getRepository(ClientUserEntity).count();
        const response = await signIn("plain-idp", "plain-admin-isolated", "carol@corp.com");
        expect(response.status).toBe(302);
        expect(String(response.headers["set-cookie"])).toContain("clientAccessToken=");
        expect(await database.getRepository(ClientUserEntity).count()).toBe(before + 1);
        // enforced 判定依旧生效(已验证证明的绕行仍被拒,允许集含 client/admin 两侧声明方)
        const bypass = await signIn("hint-idp", "hint-bypass-after-admin", "carol@corp.com");
        expect(bypass.status).toBe(403);
        expect(bypass.body).toMatchObject({ code: "ssoRequired" });
    });

    it("accepts any declaring method of the enforced domain from any application (D10 allow-set, no first-writer lockout)", async () => {
        // 多应用同域名各有声明方时允许集取并集——partner 方式是声明方之一,放行;
        // 不再是全局 map 先写者占位把 partner 用户误拒(403 ssoRequired)。
        const connections = database.getRepository(AuthConnectionEntity);
        const partnerMethod: any = await connections.save(connections.create({
            connectionKey: "partner-corp-idp", displayName: "partner-corp-idp", driverKey: "generic-oidc", methodKind: "federated",
            enabled: true, credentialRef: "fixture-partner-corp",
            publicConfig: { issuer: ISSUER, scope: "openid profile email", clientId: "fixture-client", redirectUri: "http://127.0.0.1:8084/api/auth/callback", loginDomains: ["corp.com"], ssoEnforced: true },
        } as never));
        const realms = database.getRepository(AuthRealmEntity);
        const domains = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domains.findOneOrFail({ where: {} });
        const partnerRealm: any = await realms.save(realms.create({ realmKey: "partner", identityDomainId: String(domain.identityDomainId),
            name: "Partner", enabled: true, applicationKey: "partner-app", publicConfig: { completionRedirectUri: "/after-login" } } as never));
        await database.getRepository(AuthRealmConnectionEntity).save(database.getRepository(AuthRealmConnectionEntity).create({
            realmId: String(partnerRealm.realmId), connectionId: String(partnerMethod.connectionId), enabled: true, isDefault: true, displayOrder: 0,
        } as never));
        // partner-app 的声明方经自己的入口登录 corp.com 邮箱:允许集成员放行
        const response = await signIn("partner-corp-idp", "partner-ok", "dana@corp.com", { realmKey: "partner", applicationKey: "partner-app" });
        expect(response.status).toBe(302);
        expect(String(response.headers["set-cookie"])).toContain("clientAccessToken=");
        // 无已验证证明的独立账号不受约束(erin 经 plain-idp 不签发企业邮箱证明)
        const clientSide = await signIn("plain-idp", "plain-after-partner", "erin@corp.com");
        expect(clientSide.status).toBe(302);
    });

    it("closes the cross-app bypass (D10): an enforced-domain proof is rejected from a partner entry with no enforcement of its own", async () => {
        // review H1 的失败场景:此前强制按应用收敛,partner 桶内无 enforced 声明时,
        // hint-idp 的已验证 corp.com 证明会被放行——换个应用入口即绕过 ssoRequired。
        // D10 后强制是标识级约束(声明方并集),非声明方从任何应用入口都拒绝。
        const domains = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domains.findOneOrFail({ where: {} });
        const realms = database.getRepository(AuthRealmEntity);
        const openRealm: any = await realms.save(realms.create({ realmKey: "partner-open", identityDomainId: String(domain.identityDomainId),
            name: "Partner Open", enabled: true, applicationKey: "partner-app", publicConfig: { completionRedirectUri: "/after-login" } } as never));
        const connections = database.getRepository(AuthConnectionEntity);
        const hint = await connections.findOneOrFail({ where: { connectionKey: "hint-idp" } });
        await database.getRepository(AuthRealmConnectionEntity).save(database.getRepository(AuthRealmConnectionEntity).create({
            realmId: String(openRealm.realmId), connectionId: String(hint.connectionId), enabled: true, isDefault: true, displayOrder: 0,
        } as never));
        // hint 声明 corp.com 但非 enforced 声明方:签发已验证邮箱证明 → 必须拒绝
        const response = await signIn("hint-idp", "hint-partner-bypass", "alice@corp.com", { realmKey: "partner-open", applicationKey: "partner-app" });
        expect(response.status).toBe(403);
        expect(response.body).toMatchObject({ code: "ssoRequired" });
    });
});
