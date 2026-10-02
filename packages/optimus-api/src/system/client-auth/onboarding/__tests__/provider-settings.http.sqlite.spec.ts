import "reflect-metadata";
import { ForbiddenException, INestApplication, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { randomBytes } from "crypto";
import { createConnection, Connection } from "typeorm";
import { createDatabaseConfig } from "@optimus/database-config";
import { ClientUserEntity } from "../../../../business/client-user/entities/client-user.entity";
import { ServiceRegistryEntity } from "../../../service-ops/service-registry.entity";
import { AuthConnectionEntity } from "../../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../../entities/auth-external-identity.entity";
import { AuthRealmEntity } from "../../entities/auth-realm.entity";
import { AuthRealmConnectionEntity } from "../../entities/auth-realm-connection.entity";
import { AuthIdentityDomainEntity } from "../../entities/auth-identity-domain.entity";
import { AuthCredentialEntity } from "../../entities/auth-credential.entity";
import { AuthTransactionEntity } from "../../entities/auth-transaction.entity";
import { AuthProviderIntegrationEntity } from "../auth-provider-integration.entity";
import { AuthOnboardingRunEntity } from "../auth-onboarding-run.entity";
import { AuthOnboardingPlanEntity } from "../auth-onboarding-plan.entity";
import { AuthCredentialService } from "../../auth-credential.service";
import { AuthProviderSourceService } from "../../auth-provider-source.service";
import { AuthControlPlaneService } from "../../auth-control-plane.service";
import { AuthManagedDiscoveryService } from "../auth-managed-discovery.service";
import { ProviderOnboardingRegistry } from "../provider-onboarding.registry";
import { ProviderManagementRegistry } from "../provider-management.registry";
import { SupabaseManagementAdapter } from "../supabase-management.adapter";
import { ProviderSettingsService } from "../provider-settings.service";
import { AuthOnboardingController } from "../auth-onboarding.controller";
import { AuthOnboardingService } from "../auth-onboarding.service";
import { SupabaseManagementOAuthService } from "../supabase-management-oauth.service";

describe("Provider settings HTTP with encrypted SQLite", () => {
    let db: Connection, app: INestApplication, body: any, writes: any[], key: string, sources: AuthProviderSourceService, managed: AuthManagedDiscoveryService, logs: any;
    const originalFetch = global.fetch;
    const projectRef = "abcdefghijklmnopqrst";
    const path = () => `/api/auth/onboarding/integrations/${key}/management`;
    const admin = (call: any) => call.set("Authorization", "Bearer admin");
    let mode: string;
    beforeEach(async () => {
        process.env.DATABASE_PROVIDER = "sqlite"; process.env.SQLITE_DATABASE_PATH = ":memory:";
        db = await createConnection({ ...createDatabaseConfig({ entities: [ClientUserEntity, AuthConnectionEntity, AuthExternalIdentityEntity, AuthRealmEntity, AuthRealmConnectionEntity,
            AuthIdentityDomainEntity, AuthCredentialEntity, AuthProviderIntegrationEntity, AuthOnboardingRunEntity, AuthOnboardingPlanEntity, AuthTransactionEntity, ServiceRegistryEntity], synchronize: true }), name: "settings-" + Math.random() } as any);
        logs = { createLog: jest.fn(async () => undefined) };
        const config: any = { get: (field: string) => field === "AUTH_SECRET_ENCRYPTION_KEY" ? encryptionKey : undefined };
        const encryptionKey = randomBytes(32).toString("base64");
        const credentials = new AuthCredentialService(db.getRepository(AuthCredentialEntity), config, logs);
        sources = new AuthProviderSourceService(db.getRepository(AuthConnectionEntity), db.getRepository(AuthProviderIntegrationEntity), credentials);
        const control = new AuthControlPlaneService(db.getRepository(AuthConnectionEntity), db.getRepository(AuthRealmEntity), db.getRepository(AuthRealmConnectionEntity), db.getRepository(AuthIdentityDomainEntity),
            db.getRepository(ServiceRegistryEntity), logs, { revokeByRealmConnection: async () => undefined, revokeByConnection: async () => undefined } as any, credentials, { has: () => true } as any, sources);
        const catalog = new ProviderOnboardingRegistry();
        const adapter = new SupabaseManagementAdapter(config);
        const registry = { get: (kind: string) => kind === "supabase" ? adapter : null } as unknown as ProviderManagementRegistry;
        managed = new AuthManagedDiscoveryService(db.getRepository(AuthProviderIntegrationEntity), db.getRepository(AuthOnboardingRunEntity), db.getRepository(AuthOnboardingPlanEntity), credentials, catalog, control, logs, sources, undefined, registry);
        body = { ref: projectRef, external_google_enabled: true, external_google_client_id: "fixture.apps.googleusercontent.com", external_google_secret: "upstream-secret", uri_allow_list: "https://existing.example/callback", smtp_pass: "do-not-expose" };
        writes = []; mode = "ok";
        global.fetch = jest.fn(async (_url: any, init: any = {}) => {
            if (mode === "denied") return { ok: false, status: 403 } as any;
            if (mode === "expired") return { ok: false, status: 401 } as any;
            if (init.method === "PATCH") { const patch = JSON.parse(init.body); writes.push(patch); Object.assign(body, patch); if (mode === "lost-write") throw new Error("raw-provider-secret"); }
            return { ok: true, json: async () => ({ ...body }) } as any;
        });
        const created = await managed.createSource({ providerKind: "supabase", displayName: "Fixture", values: { projectUrl: `https://${projectRef}.supabase.co`, publishableKey: "sb_publishable_fixture", redirectUri: "http://localhost:8084/api/auth/callback" }, managementCredential: { projectRef, accessToken: "management-secret" } });
        key = created.sourceKey;
        const settings = new ProviderSettingsService(db.getRepository(AuthProviderIntegrationEntity), credentials, registry, catalog, managed, logs);
        const module = await Test.createTestingModule({ controllers: [AuthOnboardingController], providers: [
            { provide: ConfigService, useValue: config }, { provide: ProviderSettingsService, useValue: settings },
            { provide: AuthOnboardingService, useValue: {} }, { provide: AuthManagedDiscoveryService, useValue: managed }, { provide: SupabaseManagementOAuthService, useValue: {} },
        ] }).compile();
        app = module.createNestApplication(); app.setGlobalPrefix("api");
        app.useGlobalGuards({ canActivate(context) { const req = context.switchToHttp().getRequest();
            if (!req.headers.authorization) throw new UnauthorizedException();
            if (req.headers.authorization !== "Bearer admin") throw new ForbiddenException();
            req.user = { id: "admin" }; return true; } });
        await app.init();
    });
    afterEach(async () => { global.fetch = originalFetch; await app.close(); await db.close(); delete process.env.DATABASE_PROVIDER; delete process.env.SQLITE_DATABASE_PATH; });
    const revision = async () => (await admin(request(app.getHttpServer()).get(path() + "/settings")).expect(200)).body.data.revision;

    it("guards HTTP access, returns redacted settings, preview does not write, and direct update validates", async () => {
        await request(app.getHttpServer()).get(path() + "/settings").expect(401);
        await request(app.getHttpServer()).post(path() + "/update").set("Authorization", "Bearer viewer").send({}).expect(403);
        const expectedRevision = await revision();
        const change = { operationKey: "google.configure", input: { enabled: false, secret: "" }, expectedRevision };
        const preview = await admin(request(app.getHttpServer()).post(path() + "/preview")).send(change).expect(200);
        expect(writes).toEqual([]);
        expect(JSON.stringify(preview.body)).not.toMatch(/upstream-secret|management-secret|do-not-expose/);
        const result = await admin(request(app.getHttpServer()).post(path() + "/update")).send(change).expect(200);
        expect(result.body.data.status).toBe("verified");
        expect(writes).toEqual([{ external_google_enabled: false }]);
        expect(body.smtp_pass).toBe("do-not-expose");
        expect(JSON.stringify(logs.createLog.mock.calls)).not.toMatch(/upstream-secret|management-secret|do-not-expose/);
    });
    it("refuses stale revision, unknown operation and cross-project input without writes", async () => {
        const expectedRevision = await revision();
        body.external_google_secret = "changed-outside";
        await admin(request(app.getHttpServer()).post(path() + "/update")).send({ operationKey: "google.configure", input: { enabled: false }, expectedRevision }).expect(409);
        const next = await revision();
        for (const change of [{ operationKey: "github.configure", input: {} }, { operationKey: "google.configure", input: { projectRef: "other" } }, { operationKey: "redirects.ensure-platform-callback", input: { redirectUri: "https://evil.example" } }]) {
            await admin(request(app.getHttpServer()).post(path() + "/update")).send({ ...change, expectedRevision: next }).expect(400);
        }
        expect(writes).toEqual([]);
    });
    it("preserves bindings, invalidates previous successful Google trial and never creates users or sessions", async () => {
        const expectedRevision = await revision();
        const imported = await managed.importMethod(key, "google", {});
        const repo = db.getRepository(AuthConnectionEntity);
        const connection = await repo.findOneOrFail({ where: { connectionKey: imported.connectionKey } });
        const before = await sources.resolve(connection, { trialOnly: true });
        await sources.recordSuccessfulAuth(connection, before.configFingerprint);
        expect((await sources.check(await repo.findOne(connection.connectionId))).signIn).toBe("passed");
        const result = await admin(request(app.getHttpServer()).post(path() + "/update")).send({ operationKey: "google.configure", input: { secret: "new-secret" }, expectedRevision }).expect(200);
        expect(result.body.data.status).toBe("verified");
        expect(JSON.stringify(result.body)).not.toContain("new-secret");
        expect((await sources.check(await repo.findOne(connection.connectionId))).signIn).toBe("pending");
        expect(await db.getRepository(AuthRealmConnectionEntity).count()).toBe(0);
        expect(await db.getRepository(ClientUserEntity).count()).toBe(0);
        expect(await repo.count()).toBe(1);
    });
    it("reports scope/expired grants safely and preserves the old discovery", async () => {
        const expectedRevision = await revision();
        for (const [nextMode, reason] of [["denied", "scope_insufficient"], ["expired", "reauthorization_required"]]) {
            mode = nextMode;
            const result = await admin(request(app.getHttpServer()).get(path() + "/settings")).expect(200);
            expect(result.body.data).toMatchObject({ status: "unavailable", reasonCode: reason });
            await admin(request(app.getHttpServer()).post(path() + "/update")).send({ operationKey: "google.configure", input: { enabled: false }, expectedRevision }).expect(403);
        }
        expect((await db.getRepository(AuthProviderIntegrationEntity).findOneOrFail({ where: { integrationKey: key } })).discoverySnapshot.methods).toHaveLength(6);
        expect(writes).toEqual([]);
    });
    it("reports a lost write as pending, and re-reading reveals the real upstream result", async () => {
        const expectedRevision = await revision(); mode = "lost-write";
        const result = await admin(request(app.getHttpServer()).post(path() + "/update")).send({ operationKey: "google.configure", input: { enabled: false }, expectedRevision }).expect(200);
        expect(result.body.data.status).toBe("pending");
        expect(JSON.stringify(result.body)).not.toContain("raw-provider-secret");
        const next = await admin(request(app.getHttpServer()).get(path() + "/settings")).expect(200);
        expect(next.body.data.values.googleEnabled).toBe(false);
        expect(writes).toHaveLength(1);
    });
});
