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
import { AuthSsoDiscoveryService } from "../auth-sso-discovery.service";
import { LoginProtectionService } from "../../user/login-protection.service";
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
import { GOOGLE_DISCOVERY_URL, GOOGLE_ISSUER } from "../providers/google-preset";
import { JwksResolver } from "../providers/jwt-verifier";

function signedIdToken(key: KeyObject, claims: Record<string, unknown>): string {
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    claims = { iat: Math.floor(Date.now()/1000), ...claims };
    const payload = `${encode({ alg: "RS256", typ: "JWT", kid: "fixture" })}.${encode(claims)}`;
    const signer = createSign("RSA-SHA256");
    signer.update(payload);
    signer.end();
    return `${payload}.${signer.sign(key).toString("base64url")}`;
}

describe("Google Provider HTTP → SQLite acceptance fixture", () => {
    let database: Connection;
    let app: INestApplication;
    let upstream: Server;
    let upstreamPort: number;
    const tokens = new Map<string, string>();
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const otherKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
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
            if (url === GOOGLE_DISCOVERY_URL) return Promise.resolve({ data: {
                issuer: GOOGLE_ISSUER,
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
            name: `auth-http-sqlite-${Date.now()}`,
        } as never);
        const domains = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domains.save(domains.create({ domainKey: "fixture-domain", name: "Fixture", enabled: true }));
        const realms = database.getRepository(AuthRealmEntity);
        const realm = await realms.save(realms.create({ realmKey: "fixture", identityDomainId: String(domain.identityDomainId),
            name: "Fixture", enabled: true, publicConfig: { completionRedirectUri: "/after-login" } }));
        // 应用行(D4):完成策略按应用行分发,未知归属 fail-closed(review M2)——夹具必须播种。
        const apps = database.getRepository(AuthApplicationEntity);
        await apps.save(apps.create({ applicationKey: "client-app", name: "站点", sessionIssuerRef: "client-session", completionPolicyRef: "client-jit", enabled: true }));
        const connections = database.getRepository(AuthConnectionEntity);
        const bindings = database.getRepository(AuthRealmConnectionEntity);
        for (const [index, key] of ["google-one", "google-two"].entries()) {
            const connection = await connections.save(connections.create({ connectionKey: key, driverKey: "generic-oidc",
                methodKind: "google", enabled: true, credentialRef: `fixture-${key}`,
                publicConfig: { issuer: GOOGLE_ISSUER, discoveryUrl: GOOGLE_DISCOVERY_URL, scope: "openid profile email",
                    clientId: "fixture-client", redirectUri: "http://127.0.0.1:8084/api/auth/callback" } }));
            await bindings.save(bindings.create({ realmId: String(realm.realmId), connectionId: String(connection.connectionId),
                enabled: true, isDefault: index === 0, displayOrder: index }));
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
        const runtime = new AuthProviderRuntimeService(connections, realms, bindings, database.getRepository(AuthTransactionEntity),
            registry, state, { resolve: async () => ({ clientSecret: "fixture-secret" }) } as any, directory, sessions, new AuthProviderSourceService(connections, { findOne: async () => null } as any, { resolve: async () => ({ clientSecret: "fixture-secret" }) } as any), { establishSession: jest.fn() } as any);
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
            { provide: LoginProtectionService, useValue: { beforeSsoDiscover: async () => 0, beforeAdminSsoBegin: async () => 0 } },
            ],
        }).compile();
        app = module.createNestApplication();
        app.setGlobalPrefix("api");
        app.use(cookieParser());
        await app.init();
        for (const [index, key] of ["google-one", "google-two"].entries()) {
            const start = await request(app.getHttpServer()).post("/api/auth/trials/realms/fixture/begin").send({ connectionKey: key });
            if (start.status !== 200) throw new Error("Trial fixture rejected: " + String(start.body?.message || start.body?.msg || start.status));
            const url = new URL(start.body.data.authorizationUrl), code = "trial-" + index;
            tokens.set(code, signedIdToken(privateKey, { iss: GOOGLE_ISSUER, aud: "fixture-client", sub: "trial-sub", nonce: url.searchParams.get("nonce"), exp: Math.floor(Date.now()/1000)+300 }));
            const complete = await request(app.getHttpServer()).get("/api/auth/callback").query({ state: url.searchParams.get("state"), code }).expect(200);
            expect(complete.headers["set-cookie"]).toBeUndefined();
        }
        expect(await database.getRepository(ClientUserEntity).count()).toBe(0);

    });

    afterAll(async () => {
        await app?.close();
        await database?.close();
        await new Promise<void>((resolve) => upstream.close(() => resolve()));
        jest.restoreAllMocks();
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    it.each([
        ["fixture", { completionRedirectUri: "/auth/callback" }],
        ["default-client", null],
    ])("consumes the provider state before presenting a bundled-site cancellation for %s", async (realmKey, publicConfig) => {
        const realms = database.getRepository(AuthRealmEntity);
        const realm = await realms.findOneOrFail({ where: { realmKey: "fixture" } });
        await realms.update(realm.realmId, { realmKey, publicConfig });
        try {
            const browser = request.agent(app.getHttpServer());
            const started = await browser.post(`/api/auth/realms/${realmKey}/begin`).send({ connectionKey: "google-one" }).expect(200);
            const state = new URL(started.body.data.authorizationUrl).searchParams.get("state");
            const callback = await browser.get("/api/auth/callback").query({ state, error: "access_denied", error_description: "internal provider detail" }).expect(302);
            expect(callback.headers.location).toBe("/auth/callback?auth_result=cancelled");
            expect(callback.headers["set-cookie"]).toBeUndefined();
            await browser.get("/api/auth/callback").query({ state, error: "access_denied" }).expect(400);
            await browser.get("/api/auth/callback").query({ state: "unknown-state", error: "access_denied" }).expect(400);
        } finally {
            await realms.update(realm.realmId, { realmKey: realm.realmKey, publicConfig: realm.publicConfig });
        }
    });

    async function beginAndSign(connectionKey: string, code: string, claims: Record<string, unknown>, key = privateKey) {
        const started = await request(app.getHttpServer()).post("/api/auth/realms/fixture/begin")
            .send({ connectionKey }).expect(200);
        const url = new URL(started.body.data.authorizationUrl);
        const state = url.searchParams.get("state")!;
        const nonce = url.searchParams.get("nonce")!;
        tokens.set(code, signedIdToken(key, {
            iss: GOOGLE_ISSUER, aud: "fixture-client", sub: "google-subject", nonce,
            exp: Math.floor(Date.now() / 1000) + 300, email: "owner@gmail.com", email_verified: true,
            ...claims,
        }));
        return state;
    }

    it("publishes ready methods and keeps one platform user across two Google connections and an email change", async () => {
        const server = app.getHttpServer();
        const config = await request(server).get("/api/auth/realms/fixture/public-config").expect(200);
        expect(config.body.data.methods.map((method: any) => method.connectionKey)).toEqual(["google-one", "google-two"]);
        const browser = request.agent(server);
        const firstState = await beginAndSign("google-one", "first", {});
        const first = await browser.get("/api/auth/callback").query({ state: firstState, code: "first" }).expect(302);
        expect(first.headers.location).toBe("/after-login");
        expect(first.headers["set-cookie"]).toEqual(expect.arrayContaining([
            expect.stringContaining("clientAccessToken="), expect.stringContaining("clientRefreshToken="),
        ]));
        expect((first.headers["set-cookie"] as unknown as string[]).every((cookie) => cookie.includes("HttpOnly"))).toBe(true);
        const firstSession = await browser.get("/api/auth/session").expect(200);
        expect(firstSession.body.data.authenticated).toBe(true);
        const userId = firstSession.body.data.user.userId;
        expect(userId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

        const secondState = await beginAndSign("google-two", "second", { email: "changed@gmail.com" });
        await browser.get("/api/auth/callback").query({ state: secondState, code: "second" }).expect(302);
        const secondSession = await browser.get("/api/auth/session").expect(200);
        expect(String(secondSession.body.data.user.userId)).toBe(userId);
        expect(await database.getRepository(ClientUserEntity).count()).toBe(1);
        expect(await database.getRepository(AuthExternalIdentityEntity).count()).toBe(2);
        expect(await database.getRepository(AuthCanonicalIdentityEntity).count()).toBe(1);
        await browser.get("/api/auth/callback").query({ state: secondState, code: "second" }).expect(400);
        await browser.post("/api/auth/session/logout").expect(200);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.authenticated).toBe(false);
    });

    it("holds a same-email but different Google subject for explicit linking without issuing a session", async () => {
        const server = app.getHttpServer();
        const ownerState = await beginAndSign("google-one", "pending-owner", {
            sub: "pending-owner", email: "pending@gmail.com",
        });
        await request(server).get("/api/auth/callback").query({ state: ownerState, code: "pending-owner" }).expect(302);
        const beforeUsers = await database.getRepository(ClientUserEntity).count();
        const beforeIdentities = await database.getRepository(AuthExternalIdentityEntity).count();
        const beforeSessions = await database.getRepository(AuthSessionEntity).count();

        const browser = request.agent(server);
        const incomingState = await beginAndSign("google-two", "pending-incoming", {
            sub: "pending-incoming", email: "pending@gmail.com",
        });
        const callback = await browser.get("/api/auth/callback")
            .query({ state: incomingState, code: "pending-incoming" }).expect(302);
        expect(callback.headers.location).toBe("/after-login?auth_link=required");
        expect(callback.headers["set-cookie"]).toEqual(expect.arrayContaining([expect.stringContaining("authPendingLink=")]));
        expect((callback.headers["set-cookie"] as unknown as string[]).join(" ")).not.toContain("clientAccessToken=");
        expect((await browser.get("/api/auth/links/pending").expect(200)).body.data.required).toBe(true);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.authenticated).toBe(false);
        expect(await database.getRepository(ClientUserEntity).count()).toBe(beforeUsers);
        expect(await database.getRepository(AuthExternalIdentityEntity).count()).toBe(beforeIdentities);
        expect(await database.getRepository(AuthSessionEntity).count()).toBe(beforeSessions);
    });

    it.each([
        ["signature", {}, otherKey],
        ["audience", { aud: "wrong-client" }, privateKey],
        ["nonce", { nonce: "wrong-nonce" }, privateKey],
    ])("rejects an invalid %s before creating a user or session", async (reason, claims, key) => {
        const beforeUsers = await database.getRepository(ClientUserEntity).count();
        const beforeSessions = await database.getRepository(AuthSessionEntity).count();
        const state = await beginAndSign("google-one", `bad-${reason}`, claims, key);
        const rejected = await request(app.getHttpServer()).get("/api/auth/callback")
            .query({ state, code: `bad-${reason}` });
        expect(rejected.status).toBeGreaterThanOrEqual(400);
        expect(rejected.headers["set-cookie"] || []).not.toEqual(expect.arrayContaining([expect.stringContaining("clientAccessToken=")]));
        expect(await database.getRepository(ClientUserEntity).count()).toBe(beforeUsers);
        expect(await database.getRepository(AuthSessionEntity).count()).toBe(beforeSessions);
        await request(app.getHttpServer()).get("/api/auth/callback").query({ state, code: `bad-${reason}` }).expect(400);
    });
    it("registers a native UUID user and carries that ID through local identity, audit, JWT and session refresh", async () => {
        const beforeUsers = await database.getRepository(ClientUserEntity).count();
        const connections = database.getRepository(AuthConnectionEntity);
        const local = await connections.save(connections.create({
            connectionKey: "username-password", driverKey: "local-password", methodKind: "password" as any, enabled: true,
            publicConfig: { version: 1, loginIdentifiers: ["username"], registrationEnabled: true,
                password: { minimumLength: 8, maximumLength: 128 }, recoveryEnabled: false, requireVerifiedIdentifier: false },
        }));
        const realm = await database.getRepository(AuthRealmEntity).findOne({ realmKey: "fixture" });
        const bindings = database.getRepository(AuthRealmConnectionEntity);
        await bindings.save(bindings.create({ realmId: realm.realmId, connectionId: local.connectionId, enabled: true }));
        const browser = request.agent(app.getHttpServer());
        const registered = await browser.post("/api/auth/realms/fixture/connections/username-password/register")
            .send({ username: "uuid_user", password: "test-password-123" });
        expect({ status: registered.status, body: registered.body }).toMatchObject({ status: 200, body: { code: 200 } });
        const session = await browser.get("/api/auth/session").expect(200);
        const userId = session.body.data.user.userId;
        expect(userId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
        const identity = await database.getRepository(AuthExternalIdentityEntity).findOne({ userId });
        expect(identity.subject).toBe(`client-user:${userId}`);
        expect((await database.getRepository(AuthAccountIdentifierEntity).findOne({ userId })).userId).toBe(userId);
        expect(await database.getRepository(AuthIdentifierAuditEntity).findOne({ actorUserId: userId })).toMatchObject({ actorUserId: userId, ownerUserId: userId });
        expect(await database.getRepository(AuthSessionEntity).findOne({ userId })).toMatchObject({ userId });
        expect(await database.getRepository(AuthLocalCredentialEntity).count()).toBe(1);
        const cookie = (registered.headers["set-cookie"] as unknown as string[]).find(item => item.startsWith("clientAccessToken="));
        const token = cookie.split(";")[0].slice("clientAccessToken=".length);
        expect(new JwtService({ secret: "fixture-platform-session-secret" }).verify(token).sub).toBe(userId);
        const refreshed = await browser.post("/api/auth/session/refresh");
        expect({ status: refreshed.status, body: refreshed.body }).toMatchObject({ status: 200, body: { code: 200 } });
        expect((await browser.get("/api/auth/session").expect(200)).body.data.user.userId).toBe(userId);
        await browser.post("/api/auth/realms/fixture/connections/username-password/register")
            .send({ username: "uuid_user", password: "test-password-123" }).expect(409);
        expect(await database.getRepository(ClientUserEntity).count()).toBe(beforeUsers + 1);
    });

});
