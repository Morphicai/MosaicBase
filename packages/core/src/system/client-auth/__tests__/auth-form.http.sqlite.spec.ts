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
import { createHmac } from "crypto";
import { execFile } from "child_process";
import { resolve } from "path";
import { promisify } from "util";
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
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";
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
import { LocalPasswordEnrollmentService } from "../providers/local-password-enrollment.service";
import { AuthProviderRegistry } from "../providers/auth-provider-registry.service";
import { AuthProviderRuntimeService } from "../providers/auth-provider-runtime.service";
import { createExampleLoginDriver } from "../../../../../../examples/auth-provider-custom-ui/server";
import { SupabasePhoneOtpProvider, supabasePhoneForm } from "../providers/supabase-phone-otp.provider";
import { SupabasePasswordProvider, supabasePasswordForm } from "../providers/supabase-password.provider";




// Real Nest controller, transaction cache, identity directory and platform sessions;
// only the external Supabase HTTP service is a deterministic fixture.
describe("FormSchema Supabase HTTP → SQLite acceptance", () => {
    let database: Connection, app: INestApplication, upstream: Server, issuer: string;
    let signupConfirmed = false, providerCalls = 0, token: string;
    let smsRequests = 0;
    const progress = new Map<string, string>();
    let state: AuthStateStoreService, runtime: AuthProviderRuntimeService;
    let invocationStarted: (() => void) | undefined, releaseInvocation: (() => void) | undefined;
    const user = { id: "fixture-supabase-user", email: "owner@example.com", email_confirmed_at: "2026-10-03T00:00:00Z", phone: "15555550100", phone_confirmed_at: "2026-10-03T00:00:00Z" };
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const originalAllowlist = process.env.AUTH_NPM_PROVIDER_ALLOWLIST;
    beforeAll(async () => {
        process.env.AUTH_NPM_PROVIDER_ALLOWLIST = "fixture-challenge,custom-login-example";
        process.env.DATABASE_PROVIDER = "sqlite"; process.env.SQLITE_DATABASE_PATH = ":memory:";
        upstream = createServer(async (req, res) => {
            res.setHeader("content-type", "application/json");
            if (req.url === "/auth/v1/user") { res.end(JSON.stringify(user)); return; }
            if (["/auth/v1/signup", "/auth/v1/token?grant_type=password", "/auth/v1/otp", "/auth/v1/verify"].includes(req.url!)) {
                providerCalls++;
                const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
                const body = JSON.parse(Buffer.concat(chunks).toString());
                if (req.url === "/auth/v1/otp") { smsRequests++; res.end("{}"); return; }
                if (req.url === "/auth/v1/verify" && body.token !== "123456") { res.statusCode = 400; res.end(JSON.stringify({ error: "invalid_otp" })); return; }
                if (body.password === "incorrect") { res.statusCode = 400; res.end(JSON.stringify({ error: "invalid_credentials" })); return; }
                if (req.url === "/auth/v1/signup" && !signupConfirmed) { res.end(JSON.stringify(user)); return; }
                const now = Math.floor(Date.now()/1000);
                const value = `${encode({ alg: "HS256" })}.${encode({ iss: issuer, aud: "authenticated", sub: user.id, iat: now, exp: now+300 })}`;
                token = `${value}.${createHmac("sha256", "fixture").update(value).digest("base64url")}`;
                res.end(JSON.stringify({ access_token: token, user })); return;
            }
            res.statusCode = 404; res.end("{}");
        });
        await new Promise<void>(resolve => upstream.listen(0, "127.0.0.1", resolve));
        issuer = `http://127.0.0.1:${(upstream.address() as any).port}/auth/v1`;
        database = await createConnection({ ...createDatabaseConfig({ entities: [ClientUserEntity, AuthIdentityDomainEntity, AuthRealmEntity, AuthConnectionEntity,
            AuthRealmConnectionEntity, AuthExternalIdentityEntity, AuthCanonicalIdentityEntity, AuthAccountIdentifierEntity, AuthIdentifierAuditEntity,
            AuthLocalCredentialEntity, AuthTransactionEntity, AuthApplicationEntity, AuthSessionEntity, AuthProviderIntegrationEntity] }), name: `form-http-${Date.now()}` } as never);
        const domains = database.getRepository(AuthIdentityDomainEntity), realms = database.getRepository(AuthRealmEntity), connections = database.getRepository(AuthConnectionEntity), bindings = database.getRepository(AuthRealmConnectionEntity);
        const integration = await database.getRepository(AuthProviderIntegrationEntity).save({ integrationKey: "fixture", providerKind: "supabase", displayName: "Fixture", enabled: true, configRevision: 1, sessionVersion: 1 });
        const domain = await domains.save(domains.create({ domainKey: "fixture-domain", name: "Fixture", enabled: true }));
        const realm = await realms.save(realms.create({ realmKey: "fixture", name: "Fixture", identityDomainId: String(domain.identityDomainId), enabled: true }));
        // 应用行(D4):完成策略按应用行分发,未知归属 fail-closed(review M2)——夹具必须播种。
        const apps = database.getRepository(AuthApplicationEntity);
        await apps.save(apps.create({ applicationKey: "client-app", name: "站点", sessionIssuerRef: "client-session", completionPolicyRef: "client-jit", enabled: true }));
        for (const [index, key] of ["email", "email-no-signup", "fixture-otp", "fixture-qr", "fixture-custom", "fixture-actions", "phone"].entries()) {
            const connection = await connections.save(connections.create({ connectionKey: key, integrationId: String(integration.integrationId), upstreamMethodKey: "email", driverKey: key === "phone" ? "supabase-phone-otp" : ["fixture-custom", "fixture-actions"].includes(key) ? "custom-login-example" : key.startsWith("fixture-") ? "fixture-challenge" : "supabase-password", methodKind: key === "phone" ? "phone" : key.startsWith("fixture-") ? "custom" : "password", enabled: true,
                publicConfig: { issuer, redirectUri: "http://127.0.0.1:8084/api/auth/callback" } }));
            await bindings.save(bindings.create({ realmId: String(realm.realmId), connectionId: String(connection.connectionId), enabled: true, isDefault: index === 0, displayOrder: index }));
        }
        const config = { get: (key: string, fallback?: unknown) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? Buffer.alloc(32, 7).toString("base64") : key === "CLIENT_USER_JWT_SECRET" ? "fixture-platform-secret" : fallback } as ConfigService;
        state = new AuthStateStoreService(new MemoryCacheService());
        const sessions = new ClientSessionService(database.getRepository(AuthSessionEntity), realms, bindings, domains, connections, new JwtService({ secret: "fixture-platform-secret" }), config, state, { verify: async () => true } as any);
        const directory = new ClientIdentityDirectoryService(database.getRepository(AuthExternalIdentityEntity), domains, connections, database.getRepository(ClientUserEntity), config, { verify: async () => true } as any);
        const provider = new SupabasePasswordProvider(), registry = new AuthProviderRegistry(); const example = createExampleLoginDriver(async (connection, transaction, values) => {
            if (values.passphrase !== "fixture-private") throw new Error("Supplier credential check failed");
            if (values.account === "delayed") { invocationStarted?.(); await new Promise<void>(resolve => { releaseInvocation = resolve; }); }
            return { connectionId: connection.connectionId, issuer: "https://custom.fixture", subject: "custom-subject", authenticatedAt: new Date(),
                evidence: { protocol: "fixture-custom" }, profile: { displayName: "Component User" } };
        });
        const initialForm = { version: 1 as const, fields: [{ id: "account", type: "text" as const, label: "Account", required: true }], actions: [{ key: "collect", label: "Continue", fieldIds: ["account"] }] };
        registry.initialize([provider, new SupabasePhoneOtpProvider(), { ...example,
            begin: async (connection, transaction) => connection.connectionKey === "fixture-actions" ? { mode: "form", form: initialForm } : example.begin(connection, transaction),
            invoke: async (connection, transaction, action, values) => {
                if (connection.connectionKey !== "fixture-actions") return example.invoke!(connection, transaction, action, values);
                if (action === "collect") return { state: { account: values.account }, form: { version: 1, fields: [{ id: "passphrase", type: "password", label: "Passphrase", required: true, secret: true }], actions: [{ key: "authenticate", label: "Authorize form" }] } };
                if (action === "authenticate" && values.passphrase === "fixture-private") return { identity: { connectionId: connection.connectionId, issuer: "https://custom.fixture", subject: "form-subject", authenticatedAt: new Date(), evidence: { protocol: "fixture-form" } } };
                throw new Error("Supplier rejected form action");
            },
        }, {
            driverKey: "fixture-challenge",
            begin: async (connection, transaction) => {
                const kind = connection.connectionKey === "fixture-qr" ? "qrcode" : "otp";
                return { mode: "form", challenge: { kind, challengeId: "challenge-" + transaction.transactionId,
                    status: "pending", expiresAt: transaction.expiresAt.toISOString(), ...(kind === "qrcode" ? { payload: "fixture:opaque-one-time-code" } : { form: { version: 1, fields: [{ id: "verification", type: "otp", label: "Verification code", required: true, secret: true }] } }) } };
            },
            getChallengeStatus: async (_connection, transaction) => ({ ...(transaction.context.challengeSchema as any), status: progress.get(transaction.transactionId) || "pending" }),
            complete: async (connection, transaction, input) => {
                if (connection.connectionKey === "fixture-qr" ? progress.get(transaction.transactionId) !== "confirmed" : input.verification !== "123456") throw new Error("Challenge not verified");
                return { connectionId: connection.connectionId, issuer: "https://challenge.fixture", subject: "fixture-user", authenticatedAt: new Date(), evidence: { protocol: "fixture-challenge" } };
            },
        }]);
        const source = { resolve: async (row: any) => ({ ...row, connectionId: String(row.connectionId), configFingerprint: "fixture-fixed", secrets: { clientKey: "sb_publishable_fixture" } }),
            describePublicMethod: async (row: any) => row.connectionKey === "phone" ? { kind: "phone", slug: "phone", name: "手机号验证码", icon: "phone", mode: "form", form: supabasePhoneForm(true) } : row.connectionKey === "fixture-actions" ? { kind: "custom-form", slug: "custom", name: "Action form", icon: "custom", mode: "form", form: initialForm } : row.driverKey === "custom-login-example" ? { kind: "custom-login", slug: "custom", name: "Custom component", icon: "custom", mode: "custom-ui", ui: { componentKey: "example-login" } } : row.driverKey === "fixture-challenge" ? { kind: "custom", slug: "custom", name: "Challenge", icon: "custom", mode: "form" } : ({ kind: "password", slug: "email", icon: "email", name: "邮箱和密码", mode: "form", form: supabasePasswordForm(row.connectionKey === "email" ? ["signIn", "signUp"] : ["signIn"]) }),
            recordSuccessfulAuth: async () => undefined } as unknown as AuthProviderSourceService;
        runtime = new AuthProviderRuntimeService(connections, realms, bindings, database.getRepository(AuthTransactionEntity), registry, state, {} as any, directory, sessions, source, { establishSession: jest.fn() } as any);
        const module = await Test.createTestingModule({ controllers: [AuthProviderController], providers: [
            { provide: AuthProviderRuntimeService, useValue: runtime }, { provide: LocalPasswordEnrollmentService, useValue: {} },
            { provide: ClientSessionService, useValue: sessions }, { provide: ConfigService, useValue: config },
        { provide: AuthSsoDiscoveryService, useValue: { discover: async () => ({ mode: "default" }) } },
        { provide: LoginProtectionService, useValue: { beforeSsoDiscover: async () => 0, beforeAdminSsoBegin: async () => 0 } },
        ] }).compile();
        app = module.createNestApplication(); app.setGlobalPrefix("api"); app.use(cookieParser()); await app.init();
    });
    afterAll(async () => { await app?.close(); await database?.close(); await new Promise<void>(resolve => upstream.close(() => resolve())); delete process.env.DATABASE_PROVIDER; delete process.env.SQLITE_DATABASE_PATH; if (originalAllowlist === undefined) delete process.env.AUTH_NPM_PROVIDER_ALLOWLIST; else process.env.AUTH_NPM_PROVIDER_ALLOWLIST = originalAllowlist; });
    const begin = async (key = "email", operation = "signIn") => (await request(app.getHttpServer()).post("/api/auth/realms/fixture/begin").send({ connectionKey: key, operation }).expect(200)).body.data.transactionId;
    const values = { identifier: "owner@example.com", password: "fixture-private-password" };

    it("leaves confirmation-required signup without a platform user, cookie or session", async () => {
        const before = await database.getRepository(ClientUserEntity).count();
        const id = await begin("email", "signUp");
        const result = await request(app.getHttpServer()).post(`/api/auth/transactions/${id}/complete`).send({ values }).expect(200);
        expect(result.body.data.verificationRequired).toBe(true); expect(result.headers["set-cookie"]).toBeUndefined();
        expect(await database.getRepository(ClientUserEntity).count()).toBe(before);
        expect(await database.getRepository(AuthSessionEntity).count()).toBe(0);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${id}/complete`).send({ values }).expect(400);
    });

    it("signs in, reads and refreshes the platform session, rejects replay and signs out", async () => {
        const browser = request.agent(app.getHttpServer()), id = await begin();
        const response = await browser.post(`/api/auth/transactions/${id}/complete`).send({ values }).expect(200);
        expect((response.headers["set-cookie"] as unknown as string[]).every((cookie: string) => cookie.includes("HttpOnly"))).toBe(true);
        expect(JSON.stringify(response.body)).not.toContain(token); expect(JSON.stringify(response.body)).not.toContain(values.password);
        const session = (await browser.get("/api/auth/session").expect(200)).body.data;
        expect(session.authenticated).toBe(true); expect(session.user.userId).toMatch(/^[0-9a-f-]{36}$/);
        const refreshed = await browser.post("/api/auth/session/refresh").expect(200);
        expect(refreshed.body.code).toBe(200);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.user.userId).toBe(session.user.userId);
        await browser.post(`/api/auth/transactions/${id}/complete`).send({ values }).expect(400);
        await browser.post("/api/auth/session/logout").expect(200);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.authenticated).toBe(false);
    });

    it("immediate signup verifies its own identity and reuses the same platform account", async () => {
        signupConfirmed = true;
        const before = await database.getRepository(ClientUserEntity).count(), id = await begin("email", "signUp");
        const response = await request(app.getHttpServer()).post(`/api/auth/transactions/${id}/complete`).send({ values }).expect(200);
        expect(response.body.data.user.userId).toBeTruthy(); expect(response.headers["set-cookie"]).toBeDefined();
        expect(await database.getRepository(ClientUserEntity).count()).toBe(before);
    });

    it("rejects undeclared or missing values before invoking the supplier", async () => {
        const before = providerCalls;
        for (const invalid of [{ ...values, secretInjected: "value" }, { identifier: values.identifier }]) {
            const id = await begin();
            await request(app.getHttpServer()).post(`/api/auth/transactions/${id}/complete`).send({ values: invalid }).expect(400);
        }
        expect(providerCalls).toBe(before);
    });

    it("rejects unsupported operations before creating a supplier transaction", async () => {
        const before = providerCalls;
        for (const operation of ["signUp", "resetPassword", "not-an-operation"]) {
            await request(app.getHttpServer()).post("/api/auth/realms/fixture/begin").send({ connectionKey: "email-no-signup", operation }).expect(400);
        }
        expect(providerCalls).toBe(before);
    });

    it("invalid password creates no session and exposes a sanitized error", async () => {
        const before = await database.getRepository(AuthSessionEntity).count(), id = await begin();
        const response = await request(app.getHttpServer()).post(`/api/auth/transactions/${id}/complete`).send({ values: { ...values, password: "incorrect" } }).expect(400);
        expect(response.headers["set-cookie"]).toBeUndefined(); expect(response.body).toMatchObject({ code: "invalid_credentials" });
        expect(JSON.stringify(response.body)).not.toContain("incorrect"); expect(await database.getRepository(AuthSessionEntity).count()).toBe(before);
    });
    it("OTP challenge submits adapter-owned field IDs and rejects reuse", async () => {
        const status = (step: string, expected = 200) => (response: any) => {
            if (response.status !== expected) throw new Error(`OTP ${step}: expected HTTP ${expected}, got ${response.status}; code=${String(response.body?.code || "unknown").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64)}`);
        };
        const browser = request.agent(app.getHttpServer());
        const response = await browser.post("/api/auth/realms/fixture/begin").send({ connectionKey: "fixture-otp" }).expect(status("begin"));
        const started = response.body.data;
        expect(started.challenge).toMatchObject({ kind: "otp", status: "pending" });
        expect(started.form.fields[0].id).toBe("verification"); expect(started).not.toHaveProperty("challengeSchema");
        await browser.post(`/api/auth/transactions/${started.transactionId}/complete`).send({ values: { verification: "123456" } }).expect(status("complete"));
        expect((await browser.get("/api/auth/session").expect(status("session"))).body.data.authenticated).toBe(true);
        await browser.post(`/api/auth/transactions/${started.transactionId}/complete`).send({ values: { verification: "123456" } }).expect(status("replay", 400));
        await browser.post("/api/auth/session/logout").expect(status("logout"));
    });

    it("QR confirmation reports progress without cookies; complete establishes the caller's session", async () => {
        const browser = request.agent(app.getHttpServer()), id = await begin("fixture-qr");
        const before = await database.getRepository(AuthSessionEntity).count();
        for (const status of ["pending", "scanned", "confirmed"]) {
            progress.set(id, status);
            const response = await browser.get(`/api/auth/transactions/${id}/status`).expect(200);
            expect(response.body.data.status).toBe(status); expect(response.headers["set-cookie"]).toBeUndefined();
            expect(response.headers["cache-control"]).toContain("no-store"); expect(response.body.data).not.toHaveProperty("user");
        }
        expect(await database.getRepository(AuthSessionEntity).count()).toBe(before);
        await browser.post(`/api/auth/transactions/${id}/complete`).send({ values: {} }).expect(200);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.authenticated).toBe(true);
        await browser.post(`/api/auth/transactions/${id}/complete`).send({ values: {} }).expect(400);
        await browser.post("/api/auth/session/logout").expect(200);
    });

    it("rejected or expired challenges cannot create a session", async () => {
        for (const status of ["rejected", "expired"] as const) {
            const id = await begin("fixture-qr");
            const raw = await state.getChallenge<Record<string, unknown>>(id);
            await state.setChallenge(id, { ...raw, status }, 60);
            const response = await request(app.getHttpServer()).post(`/api/auth/transactions/${id}/complete`).send({ values: {} }).expect(400);
            expect(response.headers["set-cookie"]).toBeUndefined();
        }
    });
    const startCustom = async () => (await request(app.getHttpServer()).post("/api/auth/realms/fixture/begin").send({ connectionKey: "fixture-custom" }).expect(200)).body.data;
    const action = async (started: any, key: string, values = {}) => request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/actions/${key}`).send({ transactionToken: started.transactionToken, values });
    const ready = async (started: any) => {
        await action(started, "prepare", { selection: { groups: ["account"] } });
        return (await action(started, "authenticate", { account: "fixture", passphrase: "fixture-private" }).then(response => { expect(response.status).toBe(200); return response; })).body.data.completionTicket;
    };

    it("publishes only three modes and custom-ui does not require FormSchema", async () => {
        const config = (await request(app.getHttpServer()).get("/api/auth/realms/fixture/public-config").expect(200)).body.data;
        expect(config.methods.every((method: any) => ["form", "redirect", "custom-ui"].includes(method.mode))).toBe(true);
        const method = config.methods.find((row: any) => row.connectionKey === "fixture-custom");
        expect(method.ui.componentKey).toBe("example-login"); expect(method).not.toHaveProperty("form"); expect(method).not.toHaveProperty("interaction");
    });

    it("custom supplier steps create a private receipt and only finish issues platform Session", async () => {
        const browser = request.agent(app.getHttpServer()), started = await startCustom();
        expect(started.mode).toBe("custom-ui"); expect(started).not.toHaveProperty("form");
        const before = await database.getRepository(AuthSessionEntity).count();
        const ticket = await ready(started);
        expect(await database.getRepository(AuthSessionEntity).count()).toBe(before);
        const result = await browser.post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: ticket }).expect(200);
        expect(result.headers["set-cookie"]).toBeDefined(); expect(result.body.data.user.nickname).toBe("Component User");
        expect(JSON.stringify(result.body)).not.toContain(ticket); expect(JSON.stringify(result.body)).not.toContain(started.transactionToken);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.authenticated).toBe(true);
        await browser.post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: ticket }).expect(400);
        await browser.post("/api/auth/session/logout").expect(200);
    });

    it("wrong owner, frontend success/user claims and cross-transaction tickets are rejected", async () => {
        const first = await startCustom(), second = await startCustom(), before = await database.getRepository(AuthSessionEntity).count();
        await request(app.getHttpServer()).post(`/api/auth/transactions/${first.transactionId}/actions/prepare`).send({ transactionToken: second.transactionToken, values: {} }).expect(403);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${first.transactionId}/complete`).send({ values: { success: true, userId: "spoofed" } }).expect(400);
        const ticket = await ready(first);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${second.transactionId}/complete`).send({ transactionToken: second.transactionToken, completionTicket: ticket }).expect(400);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${first.transactionId}/complete`).send({ transactionToken: second.transactionToken, completionTicket: ticket }).expect(403);
        expect(await database.getRepository(AuthSessionEntity).count()).toBe(before);
    });

    it("cancelled custom login cannot execute actions or redeem its pending proof", async () => {
        const started = await startCustom(), ticket = await ready(started);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/cancel`).send({ transactionToken: started.transactionToken }).expect(200);
        expect((await action(started, "prepare")).status).toBe(400);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: ticket }).expect(400);
    });

    it("a paused source cannot finish a prepared custom login", async () => {
        const started = await startCustom(), ticket = await ready(started), connections = database.getRepository(AuthConnectionEntity);
        await connections.update({ connectionKey: "fixture-custom" }, { enabled: false });
        try {
            const response = await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: ticket }).expect(400);
            expect(response.headers["set-cookie"]).toBeUndefined();
        } finally { await connections.update({ connectionKey: "fixture-custom" }, { enabled: true }); }
    });

    it("an expired receipt cannot be redeemed and supplier errors do not leak credentials", async () => {
        const started = await startCustom(); await action(started, "prepare");
        const rejected = await action(started, "authenticate", { passphrase: "private-wrong" });
        expect(rejected.status).toBe(400); expect(JSON.stringify(rejected.body)).not.toContain("private-wrong");
        const ticket = await ready(started);
        const hash = (await import("crypto")).createHash("sha256").update(ticket).digest("hex");
        await state.discardCompletion(hash);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: ticket }).expect(400);
    });

    it("concurrent actions and cancellation cannot interrupt an in-flight supplier proof", async () => {
        const started = await startCustom(); await action(started, "prepare");
        const waiting = new Promise<void>(resolve => { invocationStarted = resolve; });
        const flight = action(started, "authenticate", { account: "delayed", passphrase: "fixture-private" });
        await waiting;
        try {
            expect((await action(started, "prepare")).status).toBe(409);
            await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/cancel`).send({ transactionToken: started.transactionToken }).expect(409);
        } finally { releaseInvocation?.(); invocationStarted = undefined; }
        expect((await flight).status).toBe(200);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/cancel`).send({ transactionToken: started.transactionToken }).expect(200);
    });

    it("actions enforce input size and a per-transaction request budget", async () => {
        const started = await startCustom();
        expect((await action(started, "prepare", { large: "x".repeat(70000) })).status).toBe(400);
        for (let count = 0; count < 60; count++) expect((await action(started, "prepare")).status).toBe(200);
        expect((await action(started, "prepare")).status).toBe(400);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/cancel`).send({ transactionToken: started.transactionToken }).expect(200);
    });

    it("form actions return the next schema without SDK-defined steps and finish through the same receipt", async () => {
        const started = (await request(app.getHttpServer()).post("/api/auth/realms/fixture/begin").send({ connectionKey: "fixture-actions" }).expect(200)).body.data;
        const first = await action(started, "collect", { account: "fixture-account" });
        expect(first.status).toBe(200); expect(first.body.data.form.fields[0].id).toBe("passphrase");
        expect((await action(started, "collect", { account: "replacement" })).status).toBe(400);
        const authenticated = await action(started, "authenticate", { passphrase: "fixture-private" });
        expect(authenticated.status).toBe(200);
        const browser = request.agent(app.getHttpServer());
        await browser.post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: authenticated.body.data.completionTicket }).expect(200);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.authenticated).toBe(true);
        await browser.post("/api/auth/session/logout").expect(200);
    });

    const startPhone = async (operation = "signIn") => {
        const response = await request(app.getHttpServer()).post("/api/auth/realms/fixture/begin").send({ connectionKey: "phone", operation });
        if (response.status !== 200) throw new Error("Phone begin failed: " + String(response.body.message || response.body.msg));
        return response.body.data;
    };
    it("phone input without a country calling code stays in the same transaction without sending SMS", async () => {
        const beforeSms = smsRequests, beforeUsers = await database.getRepository(ClientUserEntity).count(), started = await startPhone();
        const invalid = await action(started, "send", { phone: "55555550100" });
        expect(invalid.status).toBe(200); expect(invalid.body.data.form.notice).toMatchObject({ kind: "error", message: expect.stringContaining("国际区号") });
        expect(invalid.body.data.completionTicket).toBeUndefined(); expect(invalid.headers["set-cookie"]).toBeUndefined();
        expect(smsRequests).toBe(beforeSms); expect(await database.getRepository(ClientUserEntity).count()).toBe(beforeUsers);
        const corrected = await action(started, "send", { phone: "+15555550100" });
        expect(corrected.status).toBe(200); expect(corrected.body.data.form.fields[0].type).toBe("otp"); expect(smsRequests).toBe(beforeSms + 1);
        await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/cancel`).send({ transactionToken: started.transactionToken }).expect(200);
    });
    it("phone form sends without a session, retries invalid code, and reuses the password account", async () => {
        const browser = request.agent(app.getHttpServer()), passwordId = await begin();
        await browser.post(`/api/auth/transactions/${passwordId}/complete`).send({ values }).expect(200);
        const owner = (await browser.get("/api/auth/session").expect(200)).body.data.user.userId;
        await browser.post("/api/auth/session/logout").expect(200);
        const beforeUsers = await database.getRepository(ClientUserEntity).count(), started = await startPhone();
        const sent = await action(started, "send", { phone: "+15555550100" });
        expect(sent.status).toBe(200); expect(sent.headers["set-cookie"]).toBeUndefined(); expect(sent.body.data.form.fields[0].type).toBe("otp");
        const beforeSms = smsRequests;
        expect((await action(started, "resend", {})).status).toBe(429); expect(smsRequests).toBe(beforeSms);
        const failed = await action(started, "verify", { code: "000000" });
        expect(failed.status).toBe(200); expect(failed.body.data.form.notice.kind).toBe("error"); expect(failed.body.data.completionTicket).toBeUndefined();
        const verified = await action(started, "verify", { code: "123456" });
        expect(verified.status).toBe(200); expect(verified.body.data.completionTicket).toBeTruthy();
        const complete = await browser.post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: verified.body.data.completionTicket }).expect(200);
        expect(complete.body.data.user).toMatchObject({ userId: owner, phone: "+15555550100", phoneVerified: true, phoneSource: "provider" });
        expect(await database.getRepository(ClientUserEntity).count()).toBe(beforeUsers);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.user.phone).toBe("+15555550100");
        await browser.post("/api/auth/session/refresh").expect(200);
        await browser.post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: verified.body.data.completionTicket }).expect(400);
        await browser.post("/api/auth/session/logout").expect(200);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.authenticated).toBe(false);
    });

    it("Domain trust records a unique verified phone alias without a local password", async () => {
        const domains = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domains.findOne({ where: { domainKey: "fixture-domain" } });
        await domains.update({ identityDomainId: domain!.identityDomainId }, { linkPolicy: { version: 1, trustedEmailSources: [], autoLinkEmailSources: [], trustedPhoneSources: ["supabase-phone-otp"], unverifiedEmailAction: "independent" } });
        const started = await startPhone("signUp"); await action(started, "send", { phone: "+15555550100" });
        const verified = await action(started, "verify", { code: "123456" });
        const complete = await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: verified.body.data.completionTicket }).expect(200);
        const aliases = await database.getRepository(AuthAccountIdentifierEntity).find({ where: { userId: complete.body.data.user.userId } });
        expect(aliases.filter(item => item.identifierKind === "phone")).toHaveLength(1); expect(aliases.find(item => item.identifierKind === "phone")?.proofSource).toBe("supabase-phone-otp");
        expect(await database.getRepository(AuthLocalCredentialEntity).count()).toBe(0);
    });

    it("composes the CLI transport and SDK through the real HTTP session boundary", async () => {
        await app.listen(0, '127.0.0.1');
        const origin = `http://127.0.0.1:${app.getHttpServer().address().port}`;
        const result = await promisify(execFile)(process.execPath, [resolve(__dirname, '../../../../../../scripts/auth-phone-otp-cli-e2e.mjs'), '--fixture-origin', origin]);
        expect(JSON.parse(result.stdout)).toMatchObject({ status: 'passed', supplierFixture: true, realSmsSent: false });
    });

    it("a new supplier subject cannot seize an existing phone and its pending proof survives independent linking", async () => {
        const originalId = user.id, usersBefore = await database.getRepository(ClientUserEntity).count();
        const alias = await database.getRepository(AuthAccountIdentifierEntity).findOneOrFail({ where: { identifierKind: 'phone' } });
        let linkId: string;
        try {
            user.id = 'new-supplier-phone-subject';
            const started = await startPhone(); await action(started, 'send', { phone: '+15555550100' });
            const verified = await action(started, 'verify', { code: '123456' });
            const rejected = await request(app.getHttpServer()).post(`/api/auth/transactions/${started.transactionId}/complete`).send({ transactionToken: started.transactionToken, completionTicket: verified.body.data.completionTicket }).expect(409);
            expect(rejected.body.code).toBe('link_required'); linkId = rejected.body.linkId;
            expect((rejected.headers['set-cookie'] as unknown as string[]).some(cookie => cookie.startsWith('authPendingLink='))).toBe(true);
            expect((rejected.headers['set-cookie'] as unknown as string[]).some(cookie => cookie.startsWith('clientAccessToken='))).toBe(false);
            expect(await database.getRepository(ClientUserEntity).count()).toBe(usersBefore);
            expect(await database.getRepository(AuthAccountIdentifierEntity).count({ where: { identifierKind: 'phone' } })).toBe(1);
            const pending: any = await state.getPendingLink(linkId);
            expect(pending.identity.verifiedPhone).toMatchObject({ value: '+15555550100', source: 'supabase-phone-otp' });
            await expect(runtime.completePendingLink(linkId, { userId: alias.userId, identityDomainId: String(alias.identityDomainId), connectionId: '0', authenticatedAt: new Date(0) })).rejects.toThrow('Fresh independent');
        } finally { user.id = originalId; }
        const passwordId = await begin();
        await request(app.getHttpServer()).post(`/api/auth/transactions/${passwordId}/complete`).send({ values }).expect(200);
        const passwordSession = await database.getRepository(AuthSessionEntity).findOneOrFail({ where: { userId: alias.userId, authMethod: 'supabase-password', status: 'active' }, order: { sessionId: 'DESC' } });
        expect(await runtime.completePendingLink(linkId!, { userId: alias.userId, identityDomainId: String(passwordSession.identityDomainId), connectionId: String(passwordSession.connectionId), authenticatedAt: passwordSession.authenticatedAt })).toMatchObject({ linked: true, userId: alias.userId });
        expect((await database.getRepository(AuthExternalIdentityEntity).findOneOrFail({ where: { subject: 'new-supplier-phone-subject' } })).userId).toBe(alias.userId);
        expect(await state.getPendingLink(linkId!)).toBeNull();
        expect(await database.getRepository(AuthAccountIdentifierEntity).count({ where: { identifierKind: 'phone' } })).toBe(1);
    });

});
