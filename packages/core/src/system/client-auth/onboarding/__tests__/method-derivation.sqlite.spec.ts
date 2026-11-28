import "reflect-metadata";
import { randomBytes } from "crypto";
import { createConnection, Connection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { ClientUserEntity } from "../../../../business/client-user/entities/client-user.entity";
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
import { ServiceRegistryEntity } from "../../../service-ops/service-registry.entity";
import { AuthCredentialService } from "../../auth-credential.service";
import { AuthProviderSourceService } from "../../auth-provider-source.service";
import { AuthControlPlaneService } from "../../auth-control-plane.service";
import { AuthProviderIntegrationService } from "../auth-provider-integration.service";
import { ProviderOnboardingRegistry } from "../provider-onboarding.registry";
import { MemoryCacheService } from "@mosaic-base/cache-contract";

/**
 * 2.4 派生语义验收（D3）：同一来源按（上游方式 × 目标应用）派生两条方式行,
 * 分别发布 client-app / admin-app;凭据引用共享来源行（派生行 credentialRef 置空回落）;
 * 策略互不污染;同应用重复派生复用既有行。
 */
describe("method derivation per (upstream method × target application)", () => {
    let database: Connection, managed: AuthProviderIntegrationService, control: AuthControlPlaneService, sources: AuthProviderSourceService;

    beforeEach(async () => {
        process.env.DATABASE_PROVIDER = "sqlite"; process.env.SQLITE_DATABASE_PATH = ":memory:";
        database = await createConnection({ ...createDatabaseConfig({ entities: [ClientUserEntity, AuthConnectionEntity, AuthExternalIdentityEntity, AuthRealmEntity, AuthRealmConnectionEntity,
            AuthIdentityDomainEntity, AuthCredentialEntity, AuthProviderIntegrationEntity, AuthOnboardingRunEntity, AuthOnboardingPlanEntity, AuthTransactionEntity, ServiceRegistryEntity], synchronize: true }), name: "derive-" + Math.random() } as any);
        const repository = <T>(type: any) => database.getRepository<T>(type);
        const logs = { createLog: jest.fn(async () => undefined) } as any;
        const credentials = new AuthCredentialService(repository(AuthCredentialEntity), { get: () => randomBytes(32).toString("base64") } as any, logs);
        sources = new AuthProviderSourceService(repository(AuthConnectionEntity), repository(AuthProviderIntegrationEntity), credentials);
        control = new AuthControlPlaneService(repository(AuthConnectionEntity), repository(AuthRealmEntity), repository(AuthRealmConnectionEntity), repository(AuthIdentityDomainEntity),
            repository(ServiceRegistryEntity), logs, { revokeByRealmConnection: async () => undefined, revokeByConnection: async () => undefined } as any, credentials, { has: () => true } as any, sources,
            { invalidate: async () => undefined } as any);
        managed = new AuthProviderIntegrationService(repository(AuthProviderIntegrationEntity), repository(AuthOnboardingRunEntity), repository(AuthOnboardingPlanEntity), credentials,
            new ProviderOnboardingRegistry(), control, logs, sources, { invalidate: async () => undefined } as any);
        const domain = await control.createIdentityDomain({ domainKey: "members", name: "Members" });
        await control.createRealm({ realmKey: "shop", name: "Shop", identityDomainId: String(domain.identityDomainId) } as any);
        await control.createRealm({ realmKey: "console", name: "Console", identityDomainId: String(domain.identityDomainId), entryDomain: "admin" } as any);
    });
    afterEach(async () => { await database.close(); delete process.env.DATABASE_PROVIDER; delete process.env.SQLITE_DATABASE_PATH; });

    it("derives two methods from one source for client-app and admin-app with shared credential fallback and independent policies", async () => {
        global.fetch = jest.fn(async () => { throw new Error("offline"); }) as never;
        const source = await managed.createSource({ providerKind: "oidc", displayName: "企业 Keycloak",
            values: { issuer: "https://idp.corp.example", clientId: "mosaic", clientSecret: "fixture-secret", redirectUri: "http://localhost:8084/api/auth/callback" } });
        // 同一上游方式 × client-app
        const forClient = await managed.importMethod(source.sourceKey, "hosted-login", { realmKey: "shop" });
        // 同一上游方式 × admin-app → 新派生行（不复用 client-app 行）
        const forAdmin = await managed.importMethod(source.sourceKey, "hosted-login", { realmKey: "console" });
        expect(forClient.reused).toBe(false);
        expect(forAdmin.reused).toBe(false);
        expect(forAdmin.connectionKey).not.toBe(forClient.connectionKey);
        // 同应用重复派生 → 复用既有行
        const again = await managed.importMethod(source.sourceKey, "hosted-login", { realmKey: "console" });
        expect(again).toMatchObject({ connectionKey: forAdmin.connectionKey, reused: true });

        const repository = database.getRepository(AuthConnectionEntity);
        const clientMethod = await repository.findOneOrFail({ where: { connectionKey: forClient.connectionKey } });
        const adminMethod = await repository.findOneOrFail({ where: { connectionKey: forAdmin.connectionKey } });
        // 凭据回落:派生行 credentialRef 置空,resolve 共享来源行凭据,密文不复制
        expect(clientMethod.credentialRef).toBeNull();
        expect(adminMethod.credentialRef).toBeNull();
        const resolved = await sources.resolve(clientMethod, { trialOnly: true });
        expect(resolved.secrets).toEqual({ clientSecret: "fixture-secret" });
        expect(JSON.stringify([clientMethod, adminMethod])).not.toContain("fixture-secret");
        // 策略独立:client 方式声明域名+enforced 准备,admin 方式不携带
        await control.updateConnectionConfiguration(clientMethod.connectionKey, { publicConfig: { loginDomains: ["corp.example"] } } as never);
        const adminAfter = await repository.findOneOrFail({ where: { connectionKey: forAdmin.connectionKey } });
        expect(adminAfter.publicConfig?.loginDomains).toBeUndefined();
        // 管理端发布规则:声明域名的方式不能被发布到管理端应用入口
        await expect(control.bindConnection("console", { connectionId: String(clientMethod.connectionId), enabled: false } as never)).rejects.toThrow("登录域名");
        // 绑定记录:两方式各归各的入口
        const bindings = await database.getRepository(AuthRealmConnectionEntity).find();
        const realmIds = new Map((await database.getRepository(AuthRealmEntity).find()).map((realm) => [String(realm.realmId), realm.realmKey]));
        const seen = bindings.map((binding) => `${realmIds.get(String(binding.realmId))}:${String(binding.connectionId) === String(clientMethod.connectionId) ? "client" : "admin"}`).sort();
        expect(seen).toEqual(["console:admin", "shop:client"]);
    });
});
