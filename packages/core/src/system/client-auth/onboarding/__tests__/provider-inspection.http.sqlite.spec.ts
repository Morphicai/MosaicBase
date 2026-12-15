import "reflect-metadata";
import { ForbiddenException, INestApplication, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { randomBytes } from "crypto";
import { createConnection, Connection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { DEFAULT_LOCAL_PASSWORD_POLICY } from "@mosaic-base/auth-provider-contract";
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
import { AuthApplicationEntity } from "../../entities/auth-application.entity";
import { AuthProviderIntegrationEntity } from "../auth-provider-integration.entity";
import { AuthOnboardingRunEntity } from "../auth-onboarding-run.entity";
import { AuthOnboardingPlanEntity } from "../auth-onboarding-plan.entity";
import { AuthCredentialService } from "../../auth-credential.service";
import { AuthProviderSourceService } from "../../auth-provider-source.service";
import { AuthControlPlaneService } from "../../auth-control-plane.service";
import { AuthProviderIntegrationService } from "../auth-provider-integration.service";
import { ProviderOnboardingRegistry } from "../provider-onboarding.registry";
import { ProviderManagementRegistry } from "../provider-management.registry";
import { SupabaseManagementAdapter } from "../supabase-management.adapter";
import { AuthSetupMcpService } from "../../../mcp/auth-setup-mcp.service";
import { AuthOnboardingController } from "../auth-onboarding.controller";

describe("Provider inspection HTTP with encrypted SQLite", () => {
    let db: Connection, app: INestApplication, body: any, writes: any[], key: string, sources: AuthProviderSourceService, control: AuthControlPlaneService, managed: AuthProviderIntegrationService, logs: any;
    const originalFetch = global.fetch;
    const projectRef = "abcdefghijklmnopqrst";
    const path = () => `/api/auth/onboarding/integrations/${key}`;
    const admin = (call: any) => call.set("Authorization", "Bearer admin");
    let mode: string, apiKeys: any[], keyCreates: any[];
    beforeEach(async () => {
        process.env.DATABASE_PROVIDER = "sqlite"; process.env.SQLITE_DATABASE_PATH = ":memory:";
        db = await createConnection({ ...createDatabaseConfig({ entities: [ClientUserEntity, AuthConnectionEntity, AuthExternalIdentityEntity, AuthRealmEntity, AuthRealmConnectionEntity,
            AuthIdentityDomainEntity, AuthCredentialEntity, AuthProviderIntegrationEntity, AuthOnboardingRunEntity, AuthOnboardingPlanEntity, AuthTransactionEntity, AuthApplicationEntity, AuthSessionEntity, AuthCanonicalIdentityEntity, ServiceRegistryEntity], synchronize: true }), name: "settings-" + Math.random() } as any);
        logs = { createLog: jest.fn(async () => undefined) };
        const config: any = { get: (field: string) => field === "AUTH_SECRET_ENCRYPTION_KEY" ? encryptionKey : undefined };
        const encryptionKey = randomBytes(32).toString("base64");
        const credentials = new AuthCredentialService(db.getRepository(AuthCredentialEntity), config, logs);
        sources = new AuthProviderSourceService(db.getRepository(AuthConnectionEntity), db.getRepository(AuthProviderIntegrationEntity), credentials);
        control = new AuthControlPlaneService(db.getRepository(AuthConnectionEntity), db.getRepository(AuthRealmEntity), db.getRepository(AuthRealmConnectionEntity), db.getRepository(AuthIdentityDomainEntity),
            db.getRepository(ServiceRegistryEntity), logs, { revokeByRealmConnection: async () => undefined, revokeByConnection: async () => undefined } as any, credentials, { has: () => true } as any, sources,
            { invalidate: async () => undefined } as any);
        const catalog = new ProviderOnboardingRegistry();
        managed = new AuthProviderIntegrationService(db.getRepository(AuthProviderIntegrationEntity), db.getRepository(AuthOnboardingRunEntity), db.getRepository(AuthOnboardingPlanEntity), credentials, catalog, control, logs, sources, { invalidate: async () => undefined } as any);
        body = { ref: projectRef, external_google_enabled: true, external_google_client_id: "fixture.apps.googleusercontent.com", external_google_secret: "upstream-secret", uri_allow_list: "https://existing.example/callback", smtp_pass: "do-not-expose" };
        writes = []; apiKeys = [{ type: "legacy", name: "anon", api_key: "legacy-anon" }]; keyCreates = []; mode = "ok";
        global.fetch = jest.fn(async (url: any, init: any = {}) => {
            if (!String(url).endsWith('/auth/v1/settings')) throw new Error('Unexpected upstream request');
            if (mode === 'denied') return { ok: false, status: 403 } as any;
            if (mode === 'offline') throw new Error('raw-provider-secret');
            return { ok: true, status: 200, json: async () => ({ external: { google: body.external_google_enabled, azure: true, github: false, email: true }, disable_signup: false }) } as any;
        });
        const created = await managed.createSource({ providerKind: "supabase", displayName: "Fixture", values: { projectUrl: `https://${projectRef}.supabase.co`, clientKey: "sb_publishable_fixture", redirectUri: "http://localhost:8084/api/auth/callback" } });
        key = created.sourceKey;
        const module = await Test.createTestingModule({ controllers: [AuthOnboardingController], providers: [
            { provide: ConfigService, useValue: config },
            { provide: ProviderOnboardingRegistry, useValue: catalog }, { provide: AuthProviderIntegrationService, useValue: managed },
        ] }).compile();
        app = module.createNestApplication(); app.setGlobalPrefix("api");
        app.useGlobalGuards({ canActivate(context) { const req = context.switchToHttp().getRequest();
            if (!req.headers.authorization) throw new UnauthorizedException();
            if (req.headers.authorization !== "Bearer admin") throw new ForbiddenException();
            req.user = { id: "admin" }; return true; } });
        await app.init();
    });
    afterEach(async () => { global.fetch = originalFetch; await app.close(); await db.close(); delete process.env.DATABASE_PROVIDER; delete process.env.SQLITE_DATABASE_PATH; });

    it("reuses an MCP source and resumes a partial publication in the intended Realm", async () => {
        const integrations = db.getRepository(AuthProviderIntegrationEntity);
        const realms = db.getRepository(AuthRealmEntity);
        const domains = db.getRepository(AuthIdentityDomainEntity);
        const authorize = new AuthSetupMcpService(integrations, realms, domains, control, managed, new ProviderOnboardingRegistry(),
            { get: () => "http://localhost:8084" } as any, {} as any);
        const invoke = (name: string, values: Record<string, unknown> = {}) => authorize.execute(name, values, "admin", "mcp-client") as Promise<any>;
        const source = await invoke("auth_register_source", {
            providerKind: "supabase", displayName: "Fixture", values: { projectRef, publicClientKey: "sb_publishable_fixture" },
        });
        expect(source).toMatchObject({ sourceKey: key, reused: true });
        expect(JSON.stringify(source)).not.toContain("sb_publishable_fixture");
        await expect(invoke("auth_register_source", {
            providerKind: "supabase", displayName: "Fixture", values: { projectRef, publicClientKey: "sb_secret_fixture" },
        })).rejects.toThrow("AUTH_PUBLIC_KEY_REQUIRED");
        const setup = await invoke("auth_list_setup");
        expect(setup.adapters).toEqual(expect.arrayContaining([expect.objectContaining({
            providerKind: "oidc", registrationAvailable: false, fields: expect.arrayContaining([expect.objectContaining({ key: "issuer" })]),
        })]));
        expect(global.fetch).not.toHaveBeenCalled();
        const target = { realmKey: "mcp-isolated", displayName: "Isolated" };
        await expect(invoke("auth_create_client_realm", target)).resolves.toMatchObject({ reused: false });
        await expect(invoke("auth_create_client_realm", target)).resolves.toMatchObject({ reused: true });
        const sibling = { realmKey: "mcp-other", displayName: "Other" };
        await invoke("auth_create_client_realm", sibling);
        const publish = { sourceKey: key, methodKey: "google", realmKey: target.realmKey, action: "enable",
            commandId: "b590c9be-e218-4760-8dd8-a58835e33c15", expectedRevision: 0 };
        await expect(invoke("auth_set_method_publication", publish)).rejects.toThrow("AUTH_PROBE_REQUIRED");
        expect(global.fetch).not.toHaveBeenCalled();
        const checked = await invoke("auth_probe_source", { sourceKey: key });
        expect(checked.methods).toEqual(expect.arrayContaining([expect.objectContaining({ methodKey: "google", upstreamState: "enabled", supported: true })]));
        const failBinding = jest.spyOn(control, "bindConnection").mockRejectedValueOnce(new Error("interrupted before binding"));
        await expect(invoke("auth_set_method_publication", publish)).rejects.toThrow("interrupted before binding");
        const paths = db.getRepository(AuthConnectionEntity);
        const orphan = await paths.findOneOrFail({ where: { upstreamMethodKey: "google" } });
        const published = await invoke("auth_set_method_publication", publish);
        expect(published).toMatchObject({ connectionKey: orphan.connectionKey, enabled: true, revision: 1 });
        failBinding.mockRestore();
        expect(await paths.count({ where: { upstreamMethodKey: "google" } })).toBe(1);
        expect(await db.getRepository(AuthRealmConnectionEntity).count()).toBe(1);
        expect((await invoke("auth_list_setup", { realmKey: sibling.realmKey })).bindings).toEqual([]);
        expect(global.fetch).toHaveBeenCalledTimes(1);
        const revoke = { ...publish, action: "revoke", expectedRevision: 1, commandId: "8c7b52c6-1974-4976-a440-17cbba34c5ab" };
        const revoked = await invoke("auth_set_method_publication", revoke);
        expect(revoked).toMatchObject({ enabled: false, revision: 2 });
        expect(await invoke("auth_set_method_publication", revoke)).toEqual(revoked);
        const enabled = await invoke("auth_set_method_publication", { ...publish, expectedRevision: 2, commandId: "1f3fb822-59c8-407e-a197-4ac88b7581db" });
        expect(enabled).toMatchObject({ enabled: true, revision: 3 });
        await expect(invoke("auth_set_method_publication", revoke)).rejects.toThrow("AUTH_PUBLICATION_CONFLICT");
        expect((await invoke("auth_list_setup", { realmKey: target.realmKey })).bindings).toEqual([expect.objectContaining({ enabled: true, revision: 3 })]);
    });

    it("publishes the existing built-in password binding without opening a sibling Realm", async () => {
        const realms = db.getRepository(AuthRealmEntity);
        const bindings = db.getRepository(AuthRealmConnectionEntity);
        const service = new AuthSetupMcpService(db.getRepository(AuthProviderIntegrationEntity), realms,
            db.getRepository(AuthIdentityDomainEntity), control, managed, new ProviderOnboardingRegistry(),
            { get: () => "http://localhost:8084" } as any, {} as any);
        const realmKey = "password-target";
        for (const key of [realmKey, "password-sibling"]) {
            await service.execute("auth_create_client_realm", { realmKey: key, displayName: key }, "admin", "mcp-client");
        }
        const connections = db.getRepository(AuthConnectionEntity);
        const connection = await connections.save(connections.create({
            connectionKey: "username-password", driverKey: "local-password", methodKind: "password",
            enabled: false, publicConfig: { ...DEFAULT_LOCAL_PASSWORD_POLICY },
        }));
        const target = await realms.findOneOrFail({ where: { realmKey } });
        const sibling = await realms.findOneOrFail({ where: { realmKey: "password-sibling" } });
        await bindings.save(bindings.create({ realmId: target.realmId, connectionId: connection.connectionId, enabled: false }));
        const siblingBinding = await bindings.save(bindings.create({ realmId: sibling.realmId, connectionId: connection.connectionId, enabled: true }));
        const publish = { connectionKey: connection.connectionKey, realmKey, action: "enable",
            commandId: "b590c9be-e218-4760-8dd8-a58835e33c15", expectedRevision: 0 };
        const execute = (params: Record<string, unknown>) => service.execute("auth_set_method_publication", params, "admin", "mcp-client");
        await expect(execute(publish)).rejects.toThrow("AUTH_PUBLICATION_CONFLICT");
        expect((await connections.findOneOrFail(connection.connectionId)).enabled).toBe(false);
        await bindings.update(siblingBinding.realmConnectionId, { enabled: false });
        const published = await execute(publish);
        expect(published).toMatchObject({ enabled: true, revision: 1 });
        expect(await execute(publish)).toEqual(published);
        expect((await bindings.findOneOrFail(siblingBinding.realmConnectionId)).enabled).toBe(false);
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('requires admin access, refreshes without management, caches repeated reads and returns no key', async () => {
        await request(app.getHttpServer()).get(path() + '/inspection').expect(401);
        await request(app.getHttpServer()).post(path() + '/inspect').set('Authorization', 'Bearer viewer').expect(403);
        const read = await admin(request(app.getHttpServer()).get(path() + '/inspection')).expect(200);
        expect(read.body.data.connectionStatus).toBe('ready');
        expect(JSON.stringify([read.body, logs.createLog.mock.calls])).not.toContain('sb_publishable_fixture');
        expect(global.fetch).toHaveBeenCalledTimes(1);
        await admin(request(app.getHttpServer()).get(path() + '/inspection')).expect(200);
        await admin(request(app.getHttpServer()).get(path() + '/methods')).expect(200);
        expect(global.fetch).toHaveBeenCalledTimes(1);
        await admin(request(app.getHttpServer()).post(path() + '/inspect')).send({}).expect(200);
        expect(global.fetch).toHaveBeenCalledTimes(2);
        const row = await db.getRepository(AuthProviderIntegrationEntity).findOneOrFail({ where: { integrationKey: key } });
        expect(row.provisioningCredentialRef).toBeFalsy();
        expect(await db.getRepository(ClientUserEntity).count()).toBe(0);
        expect(await db.getRepository(AuthSessionEntity).count()).toBe(0);
        for (const suffix of ['/management/settings', '/rediscover']) await admin(request(app.getHttpServer())[suffix.endsWith('settings') ? 'get' : 'post'](path() + suffix)).expect(404);
    });
    it('imports and reuses the original path, allows publication before optional trial and invalidates only execution changes', async () => {
        const imported = await managed.importMethod(key, 'google', {});
        expect(await managed.importMethod(key, 'google', {})).toMatchObject({ connectionKey: imported.connectionKey, reused: true });
        const repo = db.getRepository(AuthConnectionEntity);
        const connection = await repo.findOneOrFail({ where: { connectionKey: imported.connectionKey } });
        expect(await sources.check(connection)).toMatchObject({ configuration: 'passed', signIn: 'pending' });
        const domain = await control.createIdentityDomain({ domainKey: 'fixture', name: 'Fixture' });
        await control.createRealm({ realmKey: 'fixture', name: 'Fixture', identityDomainId: String(domain.identityDomainId) });
        await expect(control.bindConnection('fixture', { connectionId: String(connection.connectionId), enabled: true })).resolves.toBeDefined();
        const source = await sources.resolve(connection, { trialOnly: true });
        await sources.recordSuccessfulAuth(connection, source.configFingerprint);
        await managed.inspection(key, true);
        expect((await sources.check(await repo.findOneOrFail(connection.connectionId))).signIn).toBe('passed');
        await managed.configureIntegration(key, { displayName: 'Renamed' });
        expect((await sources.check(await repo.findOneOrFail(connection.connectionId))).signIn).toBe('passed');
        await managed.configureIntegration(key, { runtimeSecret: { clientKey: 'sb_publishable_rotated' } });
        expect((await sources.check(await repo.findOneOrFail(connection.connectionId))).signIn).toBe('pending');
        expect(await repo.count()).toBe(1);
    });
    it('imports an enabled non-Google redirect through the generic Supabase Runtime', async () => {
        const imported = await managed.importMethod(key, 'azure', {});
        const connection = await db.getRepository(AuthConnectionEntity).findOneOrFail({ where: { connectionKey: imported.connectionKey } });
        expect(connection.driverKey).toBe('supabase-social');
        expect(connection.methodKind).toBe('microsoft');
        expect(connection.publicConfig).toMatchObject({ provider: 'azure' });
        expect((await managed.methodDirectory(key)).methods).toEqual(expect.arrayContaining([expect.objectContaining({ methodKey: 'azure', supported: true, connectionKey: imported.connectionKey })]));
    });
    it('imports and publishes phone as an action form using only the existing public key', async () => {
        global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ external: { phone: true }, disable_signup: false }) } as any));
        await managed.inspection(key, true);
        const imported = await managed.importMethod(key, 'phone', {});
        const connection = await db.getRepository(AuthConnectionEntity).findOneOrFail({ where: { connectionKey: imported.connectionKey } });
        expect(connection).toMatchObject({ driverKey: 'supabase-phone-otp', methodKind: 'phone' });
        expect(await sources.describePublicMethod(connection, await sources.resolve(connection))).toMatchObject({ slug: 'phone', mode: 'form', form: { operations: ['signIn', 'signUp'], actions: [{ key: 'send' }] } });
        const domain = await control.createIdentityDomain({ domainKey: 'phone', name: 'Phone' });
        await control.createRealm({ realmKey: 'phone', name: 'Phone', identityDomainId: String(domain.identityDomainId) });
        await control.bindConnection('phone', { connectionId: String(connection.connectionId), enabled: true });
        const directory = await managed.methodDirectory(key);
        expect(directory.methods).toEqual(expect.arrayContaining([expect.objectContaining({ methodKey: 'phone', supported: true, connectionKey: imported.connectionKey })]));
        expect(await db.getRepository(AuthRealmConnectionEntity).count({ where: { connectionId: connection.connectionId, enabled: true } })).toBe(1);
        expect(await db.getRepository(AuthExternalIdentityEntity).count()).toBe(0);
        expect(JSON.stringify([directory, logs.createLog.mock.calls])).not.toContain('sb_publishable_fixture');
    });
    it('retains prior facts on unknown and stops new login on confirmed disabled evidence', async () => {
        const imported = await managed.importMethod(key, 'google', {});
        const repo = db.getRepository(AuthConnectionEntity);
        const connection = await repo.findOneOrFail({ where: { connectionKey: imported.connectionKey } });
        await sources.recordSuccessfulAuth(connection, (await sources.resolve(connection, { trialOnly: true })).configFingerprint);
        mode = 'offline';
        expect((await managed.inspection(key, true)).connectionStatus).toBe('unknown');
        expect((await managed.methodDirectory(key)).methods).toEqual(expect.arrayContaining([expect.objectContaining({ methodKey: 'google', upstreamState: 'unknown', lastKnownUpstreamState: 'enabled' })]));
        await expect(sources.resolve(await repo.findOneOrFail(connection.connectionId))).resolves.toHaveProperty('connectionKey', imported.connectionKey);
        mode = 'ok'; body.external_google_enabled = false;
        await managed.inspection(key, true);
        await expect(sources.resolve(await repo.findOneOrFail(connection.connectionId))).rejects.toThrow('upstream_method_disabled');
        expect((await repo.findOneOrFail(connection.connectionId)).enabled).toBe(true);
    });
    it('makes an invalid public key unavailable without false management scope guidance', async () => {
        const imported = await managed.importMethod(key, 'google', {});
        mode = 'denied';
        const inspection = await managed.inspection(key, true);
        expect(inspection).toMatchObject({ connectionStatus: 'needs_setup', issues: [expect.objectContaining({ code: 'runtime_client_key_rejected' })] });
        expect(JSON.stringify(inspection)).not.toContain('secrets:read');
        const row = await db.getRepository(AuthConnectionEntity).findOneOrFail({ where: { connectionKey: imported.connectionKey } });
        expect((await sources.check(row)).configuration).toBe('failed');
    });
    it('deduplicates concurrent checks and rejects a source deleted while the upstream request is pending', async () => {
        let resume, start;
        const begun = new Promise<void>(done => start = done);
        const released = new Promise<void>(done => resume = done);
        global.fetch = jest.fn(async () => { start(); await released; return { ok: true, status: 200, json: async () => ({ external: { google: true } }) } as any; });
        const first = managed.inspection(key).catch(error => error), second = managed.inspection(key).catch(error => error);
        await begun;
        await managed.deleteIntegration(key);
        resume();
        expect(await first).toBeInstanceOf(NotFoundException);
        expect(await second).toBeInstanceOf(NotFoundException);
        expect(global.fetch).toHaveBeenCalledTimes(1);
        expect(await db.getRepository(AuthProviderIntegrationEntity).count()).toBe(0);
    });
    it('rejects credential material in public config and privileged runtime keys without changing the source', async () => {
        const before = await db.getRepository(AuthProviderIntegrationEntity).findOneOrFail({ where: { integrationKey: key } });
        await admin(request(app.getHttpServer()).post(path() + '/configuration')).send({ publicConfig: { ...before.publicConfig, clientSecret: 'do-not-return' } }).expect(400);
        await admin(request(app.getHttpServer()).post(path() + '/configuration')).send({ runtimeSecret: { clientKey: 'sb_secret_do_not_use' } }).expect(400);
        const after = await db.getRepository(AuthProviderIntegrationEntity).findOneOrFail({ where: { integrationKey: key } });
        expect(after.credentialVersion).toBe(before.credentialVersion);
        expect(after.publicConfig).toEqual(before.publicConfig);
        expect(JSON.stringify(logs.createLog.mock.calls)).not.toContain('do-not-return');
    });
    it("deletes exactly one unused source with its plans and all exclusive credential versions", async () => {
        const deletedPath = `/api/auth/onboarding/integrations/${key}`;
        await request(app.getHttpServer()).delete(deletedPath).expect(401);
        await request(app.getHttpServer()).delete(deletedPath).set("Authorization", "Bearer viewer").expect(403);
        await managed.configureIntegration(key, { runtimeSecret: { clientKey: "sb_publishable_rotated" } });
        const before = await db.getRepository(AuthProviderIntegrationEntity).findOneOrFail({ where: { integrationKey: key } });
        expect(await db.getRepository(AuthOnboardingRunEntity).count()).toBe(0);
        expect(await db.getRepository(AuthCredentialEntity).count()).toBe(2);
        const response = await admin(request(app.getHttpServer()).delete(deletedPath)).expect(200);
        expect(response.body.data).toMatchObject({ deleted: true, integrationKey: key, deletedCredentialRefs: 1 });
        expect(JSON.stringify(response.body)).not.toMatch(/management-secret|rotated-management|sb_publishable_fixture/);
        expect(await db.getRepository(AuthProviderIntegrationEntity).count()).toBe(0);
        expect(await db.getRepository(AuthOnboardingRunEntity).count()).toBe(0);
        expect(await db.getRepository(AuthOnboardingPlanEntity).count()).toBe(0);
        expect(await db.getRepository(AuthCredentialEntity).count()).toBe(0);
        expect(await db.getRepository(ClientUserEntity).count()).toBe(0);
        await admin(request(app.getHttpServer()).get(path() + "/inspection")).expect(404);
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
            canonicalIssuer: `mosaic://provider/${integration.integrationId}/${domain.identityDomainId}`, canonicalSubject: "fixture-account", proofSource: "provider-account", verifiedAt: new Date() });
        await admin(request(app.getHttpServer()).delete(`/api/auth/onboarding/integrations/${key}`)).expect(409);
        expect(await db.getRepository(AuthCanonicalIdentityEntity).count()).toBe(1);
        expect(await db.getRepository(ClientUserEntity).count()).toBe(1);
    });

});
