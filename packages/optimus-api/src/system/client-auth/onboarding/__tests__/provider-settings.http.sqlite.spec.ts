import "reflect-metadata";
import { ForbiddenException, INestApplication, NotFoundException, UnauthorizedException } from "@nestjs/common";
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
import { AuthSessionEntity, AuthSessionStatus } from "../../entities/auth-session.entity";
import { AuthCanonicalIdentityEntity } from "../../entities/auth-canonical-identity.entity";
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
    let db: Connection, app: INestApplication, body: any, writes: any[], key: string, sources: AuthProviderSourceService, control: AuthControlPlaneService, managed: AuthManagedDiscoveryService, logs: any;
    const originalFetch = global.fetch;
    const projectRef = "abcdefghijklmnopqrst";
    const path = () => `/api/auth/onboarding/integrations/${key}/management`;
    const admin = (call: any) => call.set("Authorization", "Bearer admin");
    let mode: string, apiKeys: any[], keyCreates: any[];
    beforeEach(async () => {
        process.env.DATABASE_PROVIDER = "sqlite"; process.env.SQLITE_DATABASE_PATH = ":memory:";
        db = await createConnection({ ...createDatabaseConfig({ entities: [ClientUserEntity, AuthConnectionEntity, AuthExternalIdentityEntity, AuthRealmEntity, AuthRealmConnectionEntity,
            AuthIdentityDomainEntity, AuthCredentialEntity, AuthProviderIntegrationEntity, AuthOnboardingRunEntity, AuthOnboardingPlanEntity, AuthTransactionEntity, AuthSessionEntity, AuthCanonicalIdentityEntity, ServiceRegistryEntity], synchronize: true }), name: "settings-" + Math.random() } as any);
        logs = { createLog: jest.fn(async () => undefined) };
        const config: any = { get: (field: string) => field === "AUTH_SECRET_ENCRYPTION_KEY" ? encryptionKey : undefined };
        const encryptionKey = randomBytes(32).toString("base64");
        const credentials = new AuthCredentialService(db.getRepository(AuthCredentialEntity), config, logs);
        sources = new AuthProviderSourceService(db.getRepository(AuthConnectionEntity), db.getRepository(AuthProviderIntegrationEntity), credentials);
        control = new AuthControlPlaneService(db.getRepository(AuthConnectionEntity), db.getRepository(AuthRealmEntity), db.getRepository(AuthRealmConnectionEntity), db.getRepository(AuthIdentityDomainEntity),
            db.getRepository(ServiceRegistryEntity), logs, { revokeByRealmConnection: async () => undefined, revokeByConnection: async () => undefined } as any, credentials, { has: () => true } as any, sources);
        const catalog = new ProviderOnboardingRegistry();
        const adapter = new SupabaseManagementAdapter(config);
        const registry = { get: (kind: string) => kind === "supabase" ? adapter : null } as unknown as ProviderManagementRegistry;
        managed = new AuthManagedDiscoveryService(db.getRepository(AuthProviderIntegrationEntity), db.getRepository(AuthOnboardingRunEntity), db.getRepository(AuthOnboardingPlanEntity), credentials, catalog, control, logs, sources, undefined, registry);
        body = { ref: projectRef, external_google_enabled: true, external_google_client_id: "fixture.apps.googleusercontent.com", external_google_secret: "upstream-secret", uri_allow_list: "https://existing.example/callback", smtp_pass: "do-not-expose" };
        writes = []; apiKeys = [{ type: "legacy", name: "anon", api_key: "legacy-anon" }]; keyCreates = []; mode = "ok";
        global.fetch = jest.fn(async (url: any, init: any = {}) => {
            if (mode === "denied") return { ok: false, status: 403 } as any;
            if (mode === "expired") return { ok: false, status: 401 } as any;
            if (String(url).includes("/api-keys")) {
                if (init.method === "POST") {
                    if (mode === "key-write-denied") return { ok: false, status: 403 } as any;
                    keyCreates.push(JSON.parse(init.body));
                    const created = { type: "publishable", api_key: "sb_publishable_automated" };
                    apiKeys.push(created);
                    return { ok: true, status: 201, json: async () => created } as any;
                }
                return { ok: true, status: 200, json: async () => apiKeys } as any;
            }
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

    it("imports an integrated Google draft without shared credentials and blocks publication until configured and tested", async () => {
        await db.getRepository(AuthProviderIntegrationEntity).update({ integrationKey: key }, { credentialRef: null });
        const imported = await admin(request(app.getHttpServer()).post(`/api/auth/onboarding/integrations/${key}/methods/google/import`)).send({}).expect(201);
        expect(imported.body.data.next).toBe("configure_runtime_then_trial");
        const connectionKey = imported.body.data.connectionKey;
        const repo = db.getRepository(AuthConnectionEntity);
        const connection = await repo.findOneOrFail({ where: { connectionKey } });
        expect(connection.driverKey).toBe("supabase-google");
        expect(connection.credentialRef).toBeNull();
        expect(await sources.check(connection)).toMatchObject({ configuration: "failed", signIn: "unavailable", reasonCode: "runtime_publishable_key_missing" });
        const domain = await control.createIdentityDomain({ domainKey: "draft-domain", name: "Draft" });
        await control.createRealm({ realmKey: "draft-realm", name: "Draft", identityDomainId: String(domain.identityDomainId) });
        await expect(control.bindConnection("draft-realm", { connectionId: String(connection.connectionId), enabled: true })).rejects.toThrow();
        expect(await db.getRepository(AuthRealmConnectionEntity).count()).toBe(0);
        const repeated = await admin(request(app.getHttpServer()).post(`/api/auth/onboarding/integrations/${key}/methods/google/import`)).send({}).expect(201);
        expect(repeated.body.data).toMatchObject({ connectionKey, reused: true });
        expect(await repo.count()).toBe(1);
        // Automatic preparation reuses the same draft; it is still not login proof.
        const change = { operationKey: "runtime.prepare", input: {}, expectedRevision: await revision() };
        const preview = await admin(request(app.getHttpServer()).post(path() + "/preview")).send(change).expect(200);
        expect(preview.body.data.changes).toEqual([{ field: "runtimeCredentialConfigured", before: false, after: true }]);
        expect(keyCreates).toHaveLength(0);
        const prepared = await admin(request(app.getHttpServer()).post(path() + "/update")).send(change).expect(200);
        expect(prepared.body.data).toMatchObject({ status: "verified", settings: { values: { runtimeCredentialConfigured: true } } });
        expect(keyCreates).toEqual([{ type: "publishable", name: "Optimus Auth", description: "Public authentication client for Optimus" }]);
        expect(writes).toHaveLength(0);
        const credentialRows = await db.getRepository(AuthCredentialEntity).find();
        expect(JSON.stringify([prepared.body, credentialRows, logs.createLog.mock.calls])).not.toContain("sb_publishable_automated");
        expect(await sources.check(await repo.findOneOrFail(connection.connectionId))).toMatchObject({ configuration: "passed", signIn: "pending" });
        await expect(control.bindConnection("draft-realm", { connectionId: String(connection.connectionId), enabled: true })).rejects.toThrow("method_trial_required");
        expect(await db.getRepository(AuthRealmConnectionEntity).count()).toBe(0);
        expect(await db.getRepository(ClientUserEntity).count()).toBe(0);
        expect(await db.getRepository(AuthSessionEntity).count()).toBe(0);
        expect(await repo.count()).toBe(1);
        await admin(request(app.getHttpServer()).post(path() + "/update")).send({ ...change, expectedRevision: await revision() }).expect(200);
        expect(keyCreates).toHaveLength(1);
    });

    it("prepares runtime credentials by reading an existing publishable key without creating another", async () => {
        await db.getRepository(AuthProviderIntegrationEntity).update({ integrationKey: key }, { credentialRef: null });
        apiKeys.push({ type: "publishable", api_key: "sb_publishable_reused" });
        const result = await admin(request(app.getHttpServer()).post(path() + "/update")).send({ operationKey: "runtime.prepare", input: {}, expectedRevision: await revision() }).expect(200);
        expect(result.body.data.status).toBe("verified");
        expect(keyCreates).toHaveLength(0);
        expect(JSON.stringify([result.body, logs.createLog.mock.calls])).not.toContain("sb_publishable_reused");
    });

    it("returns Secrets Write denial without dropping discovery or creating a local credential", async () => {
        const integrations = db.getRepository(AuthProviderIntegrationEntity);
        await integrations.update({ integrationKey: key }, { credentialRef: null });
        const expectedRevision = await revision(); mode = "key-write-denied";
        const result = await admin(request(app.getHttpServer()).post(path() + "/update")).send({ operationKey: "runtime.prepare", input: {}, expectedRevision }).expect(200);
        expect(result.body.data).toMatchObject({ status: "rejected", reasonCode: "scope_insufficient", requiredScope: "secrets:write" });
        const current = await integrations.findOneOrFail({ where: { integrationKey: key } });
        expect(current.credentialRef).toBeNull();
        expect(current.discoverySnapshot.methods).toHaveLength(6);
        expect(keyCreates).toHaveLength(0);
    });
    it("refuses stale revision, unknown operation and cross-project input without writes", async () => {
        const expectedRevision = await revision();
        body.external_google_secret = "changed-outside";
        await admin(request(app.getHttpServer()).post(path() + "/update")).send({ operationKey: "google.configure", input: { enabled: false }, expectedRevision }).expect(409);
        const next = await revision();
        for (const change of [{ operationKey: "github.configure", input: {} }, { operationKey: "google.configure", input: { projectRef: "other" } }, { operationKey: "redirects.ensure-platform-callback", input: { redirectUri: "https://evil.example" } }, { operationKey: "runtime.prepare", input: { projectRef: "other" } }, { operationKey: "runtime.prepare", input: { publishableKey: "browser-key" } }]) {
            await admin(request(app.getHttpServer()).post(path() + "/update")).send({ ...change, expectedRevision: next }).expect(400);
        }
        expect(writes).toEqual([]);
        expect(keyCreates).toEqual([]);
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

    it("deletes exactly one unused source with its plans and all exclusive credential versions", async () => {
        const deletedPath = `/api/auth/onboarding/integrations/${key}`;
        await request(app.getHttpServer()).delete(deletedPath).expect(401);
        await request(app.getHttpServer()).delete(deletedPath).set("Authorization", "Bearer viewer").expect(403);
        await managed.discover({ providerKind: "supabase", integrationKey: key, provisioningPayload: { projectRef, accessToken: "rotated-management" } });
        const before = await db.getRepository(AuthProviderIntegrationEntity).findOneOrFail({ where: { integrationKey: key } });
        expect(await db.getRepository(AuthOnboardingRunEntity).count()).toBe(1);
        expect(await db.getRepository(AuthCredentialEntity).count()).toBe(3);
        const response = await admin(request(app.getHttpServer()).delete(deletedPath)).expect(200);
        expect(response.body.data).toMatchObject({ deleted: true, integrationKey: key, deletedCredentialRefs: 2 });
        expect(JSON.stringify(response.body)).not.toMatch(/management-secret|rotated-management|sb_publishable_fixture/);
        expect(await db.getRepository(AuthProviderIntegrationEntity).count()).toBe(0);
        expect(await db.getRepository(AuthOnboardingRunEntity).count()).toBe(0);
        expect(await db.getRepository(AuthOnboardingPlanEntity).count()).toBe(0);
        expect(await db.getRepository(AuthCredentialEntity).count()).toBe(0);
        expect(await db.getRepository(ClientUserEntity).count()).toBe(0);
        await admin(request(app.getHttpServer()).get(path() + "/settings")).expect(404);
        await admin(request(app.getHttpServer()).delete(deletedPath)).expect(404);
        expect(logs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "delete_integration" }));
    });

    it("keeps credential versions referenced by another source", async () => {
        const repo = db.getRepository(AuthProviderIntegrationEntity);
        const original = await repo.findOneOrFail({ where: { integrationKey: key } });
        const sibling = await repo.save(repo.create({ ...original, integrationId: undefined, integrationKey: "keep-shared", displayName: "Keep" }));
        const count = await db.getRepository(AuthCredentialEntity).count();
        const response = await admin(request(app.getHttpServer()).delete(`/api/auth/onboarding/integrations/${key}`)).expect(200);
        expect(response.body.data.deletedCredentialRefs).toBe(0);
        expect(await db.getRepository(AuthCredentialEntity).count()).toBe(count);
        expect(await repo.findOne({ where: { integrationId: sibling.integrationId } })).not.toBeUndefined();
    });

    it("cleans configured and published paths, archived paths and trial records when no users consumed them", async () => {
        const imported = await managed.importMethod(key, "google", {});
        const connection = await db.getRepository(AuthConnectionEntity).findOneOrFail({ where: { connectionKey: String(imported.connectionKey) } });
        const domain = await db.getRepository(AuthIdentityDomainEntity).save({ domainKey: "cleanup", name: "Cleanup" });
        const realm = await db.getRepository(AuthRealmEntity).save({ realmKey: "cleanup", name: "Cleanup", identityDomainId: domain.identityDomainId });
        await db.getRepository(AuthRealmConnectionEntity).save({ realmId: realm.realmId, connectionId: connection.connectionId, enabled: true });
        await db.getRepository(AuthTransactionEntity).save({ transactionId: "trial-only", connectionId: connection.connectionId, realmId: realm.realmId, flowType: "oidc", expiresAt: new Date(Date.now() + 60_000) });
        await db.getRepository(AuthConnectionEntity).update({ connectionId: connection.connectionId }, { archivedAt: new Date() });
        const response = await admin(request(app.getHttpServer()).delete(`/api/auth/onboarding/integrations/${key}`)).expect(200);
        expect(response.body.data.deletedConnections).toBe(1);
        expect(await db.getRepository(AuthConnectionEntity).count()).toBe(0);
        expect(await db.getRepository(AuthRealmConnectionEntity).count()).toBe(0);
        expect(await db.getRepository(AuthTransactionEntity).count()).toBe(0);
        expect(await db.getRepository(AuthCredentialEntity).count()).toBe(0);
        expect(await db.getRepository(AuthRealmEntity).count()).toBe(1);
    });

    it("refuses deletion if even an archived path has an associated user identity", async () => {
        const imported = await managed.importMethod(key, "google", {});
        const connection = await db.getRepository(AuthConnectionEntity).findOneOrFail({ where: { connectionKey: String(imported.connectionKey) } });
        const domain = await db.getRepository(AuthIdentityDomainEntity).save({ domainKey: "used", name: "Used" });
        const user = await db.getRepository(ClientUserEntity).save({ username: "used-user" });
        await db.getRepository(AuthExternalIdentityEntity).save({ identityDomainId: domain.identityDomainId, connectionId: connection.connectionId, userId: user.userId, issuer: "https://fixture.example", subject: "used", verifiedAt: new Date() });
        await db.getRepository(AuthConnectionEntity).update({ connectionId: connection.connectionId }, { archivedAt: new Date() });
        const response = await admin(request(app.getHttpServer()).delete(`/api/auth/onboarding/integrations/${key}`)).expect(409);
        expect(response.body.message).toContain("用户");
        expect(await db.getRepository(AuthProviderIntegrationEntity).count()).toBe(1);
        expect(await db.getRepository(AuthExternalIdentityEntity).count()).toBe(1);
        expect(await db.getRepository(ClientUserEntity).count()).toBe(1);
    });

    it("refuses deletion when a historical user session references the source", async () => {
        const imported = await managed.importMethod(key, "google", {});
        const connection = await db.getRepository(AuthConnectionEntity).findOneOrFail({ where: { connectionKey: String(imported.connectionKey) } });
        const domain = await db.getRepository(AuthIdentityDomainEntity).save({ domainKey: "sessions", name: "Sessions" });
        const realm = await db.getRepository(AuthRealmEntity).save({ realmKey: "sessions", name: "Sessions", identityDomainId: domain.identityDomainId });
        const user = await db.getRepository(ClientUserEntity).save({ username: "session-user" });
        await db.getRepository(AuthSessionEntity).save({ sid: "used-session", identityDomainId: domain.identityDomainId, realmId: realm.realmId, connectionId: connection.connectionId, userId: user.userId, authMethod: "google", authenticatedAt: new Date(), expiresAt: new Date(), status: AuthSessionStatus.EXPIRED });
        await admin(request(app.getHttpServer()).delete(`/api/auth/onboarding/integrations/${key}`)).expect(409);
        expect(await db.getRepository(AuthSessionEntity).count()).toBe(1);
    });

    it("keeps a source referenced by a provider-account user anchor even without a current path", async () => {
        const integration = await db.getRepository(AuthProviderIntegrationEntity).findOneOrFail({ where: { integrationKey: key } });
        const domain = await db.getRepository(AuthIdentityDomainEntity).save({ domainKey: "anchored", name: "Anchored" });
        const user = await db.getRepository(ClientUserEntity).save({ username: "anchored-user" });
        await db.getRepository(AuthCanonicalIdentityEntity).save({ identityDomainId: domain.identityDomainId, userId: user.userId,
            canonicalIssuer: `optimus://provider/${integration.integrationId}/${domain.identityDomainId}`, canonicalSubject: "fixture-account", proofSource: "provider-account", verifiedAt: new Date() });
        await admin(request(app.getHttpServer()).delete(`/api/auth/onboarding/integrations/${key}`)).expect(409);
        expect(await db.getRepository(AuthCanonicalIdentityEntity).count()).toBe(1);
        expect(await db.getRepository(ClientUserEntity).count()).toBe(1);
    });

    it("does not recreate a deleted source when an in-flight discovery returns", async () => {
        const fetchBefore = global.fetch;
        let release: () => void, began: () => void;
        const started = new Promise<void>(done => began = done);
        const continueRead = new Promise<void>(done => release = done);
        global.fetch = jest.fn(async (url: any, init: any) => {
            if (String(url).endsWith("/config/auth")) { began(); await continueRead; }
            return fetchBefore(url, init);
        });
        const pending = managed.rediscover(key).catch(error => error);
        await started;
        await admin(request(app.getHttpServer()).delete(`/api/auth/onboarding/integrations/${key}`)).expect(200);
        release();
        expect(await pending).toBeInstanceOf(NotFoundException);
        expect(await db.getRepository(AuthProviderIntegrationEntity).count()).toBe(0);
    });
});
