import { AuthProviderSourceService } from "../auth-provider-source.service";
import "../providers/__tests__/federation-test-runtime";
import "reflect-metadata";
import axios from "axios";
import cookieParser from "cookie-parser";
import { ConfigService } from "@nestjs/config";
import { INestApplication } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Test } from "@nestjs/testing";
import { MemoryCacheService } from "@optimus/cache-contract";
import { createDatabaseConfig } from "@optimus/database-config";
import { createHmac } from "crypto";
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
import { LocalPasswordEnrollmentService } from "../providers/local-password-enrollment.service";
import { AuthProviderRegistry } from "../providers/auth-provider-registry.service";
import { AuthProviderRuntimeService } from "../providers/auth-provider-runtime.service";
import { createExampleLoginDriver } from "../../../../../../examples/auth-provider-custom-ui/server";
import { SupabasePasswordProvider, supabasePasswordForm } from "../providers/supabase-password.provider";




// Real Nest controller, transaction cache, identity directory and platform sessions;
// only the external Supabase HTTP service is a deterministic fixture.
describe("FormSchema Supabase HTTP → SQLite acceptance", () => {
    let database: Connection, app: INestApplication, upstream: Server, issuer: string;
    let signupConfirmed = false, providerCalls = 0, token: string;
    const progress = new Map<string, string>();
    let state: AuthStateStoreService;
    let invocationStarted: (() => void) | undefined, releaseInvocation: (() => void) | undefined;
    const user = { id: "fixture-supabase-user", email: "owner@example.com", email_confirmed_at: "2026-10-03T00:00:00Z" };
    const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const originalAllowlist = process.env.AUTH_NPM_PROVIDER_ALLOWLIST;
    beforeAll(async () => {
        process.env.AUTH_NPM_PROVIDER_ALLOWLIST = "fixture-challenge,custom-login-example";
        process.env.DATABASE_PROVIDER = "sqlite"; process.env.SQLITE_DATABASE_PATH = ":memory:";
        upstream = createServer(async (req, res) => {
            res.setHeader("content-type", "application/json");
            if (req.url === "/auth/v1/user") { res.end(JSON.stringify(user)); return; }
            if (["/auth/v1/signup", "/auth/v1/token?grant_type=password"].includes(req.url!)) {
                providerCalls++;
                const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
                const body = JSON.parse(Buffer.concat(chunks).toString());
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
            AuthLocalCredentialEntity, AuthTransactionEntity, AuthSessionEntity, AuthProviderIntegrationEntity] }), name: `form-http-${Date.now()}` } as never);
        const domains = database.getRepository(AuthIdentityDomainEntity), realms = database.getRepository(AuthRealmEntity), connections = database.getRepository(AuthConnectionEntity), bindings = database.getRepository(AuthRealmConnectionEntity);
        const integration = await database.getRepository(AuthProviderIntegrationEntity).save({ integrationKey: "fixture", providerKind: "supabase", displayName: "Fixture", enabled: true, configRevision: 1, sessionVersion: 1 });
        const domain = await domains.save(domains.create({ domainKey: "fixture-domain", name: "Fixture", enabled: true }));
        const realm = await realms.save(realms.create({ realmKey: "fixture", name: "Fixture", identityDomainId: String(domain.identityDomainId), enabled: true }));
        for (const [index, key] of ["email", "email-no-signup", "fixture-otp", "fixture-qr", "fixture-custom", "fixture-actions"].entries()) {
            const connection = await connections.save(connections.create({ connectionKey: key, integrationId: String(integration.integrationId), upstreamMethodKey: "email", driverKey: ["fixture-custom", "fixture-actions"].includes(key) ? "custom-login-example" : key.startsWith("fixture-") ? "fixture-challenge" : "supabase-password", methodKind: key.startsWith("fixture-") ? "custom" : "password", enabled: true,
                publicConfig: { issuer, redirectUri: "http://127.0.0.1:8084/api/auth/callback" } }));
            await bindings.save(bindings.create({ realmId: String(realm.realmId), connectionId: String(connection.connectionId), enabled: true, isDefault: index === 0, displayOrder: index }));
        }
        const config = { get: (key: string, fallback?: unknown) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? Buffer.alloc(32, 7).toString("base64") : key === "CLIENT_USER_JWT_SECRET" ? "fixture-platform-secret" : fallback } as ConfigService;
        state = new AuthStateStoreService(new MemoryCacheService());
        const sessions = new ClientSessionService(database.getRepository(AuthSessionEntity), realms, bindings, domains, connections, new JwtService({ secret: "fixture-platform-secret" }), config, state);
        const directory = new ClientIdentityDirectoryService(database.getRepository(AuthExternalIdentityEntity), domains, connections, database.getRepository(ClientUserEntity), config);
        const provider = new SupabasePasswordProvider(), registry = new AuthProviderRegistry(); const example = createExampleLoginDriver(async (connection, transaction, values) => {
            if (values.passphrase !== "fixture-private") throw new Error("Supplier credential check failed");
            if (values.account === "delayed") { invocationStarted?.(); await new Promise<void>(resolve => { releaseInvocation = resolve; }); }
            return { connectionId: connection.connectionId, issuer: "https://custom.fixture", subject: "custom-subject", authenticatedAt: new Date(),
                evidence: { protocol: "fixture-custom" }, profile: { displayName: "Component User" } };
        });
        const initialForm = { version: 1 as const, fields: [{ id: "account", type: "text" as const, label: "Account", required: true }], actions: [{ key: "collect", label: "Continue", fieldIds: ["account"] }] };
        registry.initialize([provider, { ...example,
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
            describePublicMethod: async (row: any) => row.connectionKey === "fixture-actions" ? { kind: "custom-form", slug: "custom", name: "Action form", icon: "custom", mode: "form", form: initialForm } : row.driverKey === "custom-login-example" ? { kind: "custom-login", slug: "custom", name: "Custom component", icon: "custom", mode: "custom-ui", ui: { componentKey: "example-login" } } : row.driverKey === "fixture-challenge" ? { kind: "custom", slug: "custom", name: "Challenge", icon: "custom", mode: "form" } : ({ kind: "password", slug: "email", icon: "email", name: "邮箱和密码", mode: "form", form: supabasePasswordForm(row.connectionKey === "email" ? ["signIn", "signUp"] : ["signIn"]) }),
            recordSuccessfulAuth: async () => undefined } as unknown as AuthProviderSourceService;
        const runtime = new AuthProviderRuntimeService(connections, realms, bindings, database.getRepository(AuthTransactionEntity), registry, state, {} as any, directory, sessions, source);
        const module = await Test.createTestingModule({ controllers: [AuthProviderController], providers: [
            { provide: AuthProviderRuntimeService, useValue: runtime }, { provide: LocalPasswordEnrollmentService, useValue: {} },
            { provide: ClientSessionService, useValue: sessions }, { provide: ConfigService, useValue: config },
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
        const browser = request.agent(app.getHttpServer());
        const response = await browser.post("/api/auth/realms/fixture/begin").send({ connectionKey: "fixture-otp" }).expect(200);
        const started = response.body.data;
        expect(started.challenge).toMatchObject({ kind: "otp", status: "pending" });
        expect(started.form.fields[0].id).toBe("verification"); expect(started).not.toHaveProperty("challengeSchema");
        await browser.post(`/api/auth/transactions/${started.transactionId}/complete`).send({ values: { verification: "123456" } }).expect(200);
        expect((await browser.get("/api/auth/session").expect(200)).body.data.authenticated).toBe(true);
        await browser.post(`/api/auth/transactions/${started.transactionId}/complete`).send({ values: { verification: "123456" } }).expect(400);
        await browser.post("/api/auth/session/logout").expect(200);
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

});
