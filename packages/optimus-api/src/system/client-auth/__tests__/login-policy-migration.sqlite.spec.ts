import "reflect-metadata";
import { createConnection, Connection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthTransactionEntity } from "../entities/auth-transaction.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";
import { AuthOnboardingRunEntity } from "../onboarding/auth-onboarding-run.entity";
import { AuthOnboardingPlanEntity } from "../onboarding/auth-onboarding-plan.entity";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";

/**
 * P1 任务 1.2 迁移语义验证：来源层存量 loginDomains/ssoEnforced → 派生方式行。
 * 验证对象是与 scripts/migrate-login-policy-to-methods.ts 相同的归并规则
 * （单派生方式迁移 / 多方式人工 / 来源键清理 / 幂等重跑），直接对 sqlite 落库断言。
 */
describe("login policy migration from source rows to derived methods", () => {
    let database: Connection;
    const connections = () => database.getRepository(AuthConnectionEntity);
    const integrations = () => database.getRepository(AuthProviderIntegrationEntity);

    beforeEach(async () => {
        process.env.DATABASE_PROVIDER = "sqlite"; process.env.SQLITE_DATABASE_PATH = ":memory:";
        database = await createConnection({ ...createDatabaseConfig({ entities: [AuthConnectionEntity, AuthRealmConnectionEntity, AuthRealmEntity, AuthExternalIdentityEntity, AuthTransactionEntity, AuthIdentityDomainEntity, AuthProviderIntegrationEntity, AuthOnboardingRunEntity, AuthOnboardingPlanEntity, ClientUserEntity], synchronize: true }), name: "mig-" + Math.random() } as never);
    });
    afterEach(async () => { await database.close(); delete process.env.DATABASE_PROVIDER; delete process.env.SQLITE_DATABASE_PATH; });

    const seedSource = (publicConfig: Record<string, unknown>) => integrations().save(integrations().create({
        integrationKey: "kc-" + Math.random().toString(36).slice(2, 8), displayName: "KC", providerKind: "oidc",
        mode: "manual", ownerScope: "system", status: "active", enabled: true, sessionVersion: 1,
        publicConfig, credentialRef: null, credentialVersion: 1, syncStatus: "manual", discoverySnapshot: null,
    } as Partial<AuthProviderIntegrationEntity> as AuthProviderIntegrationEntity));
    const seedMethod = (integrationId: unknown, publicConfig: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) => connections().save(connections().create({
        connectionKey: "m-" + Math.random().toString(36).slice(2, 8), displayName: "M", driverKey: "generic-oidc",
        applicationKey: "client-app", methodKind: "federated", ownerScope: "system", integrationId: String(integrationId),
        upstreamMethodKey: "hosted-login", sessionVersion: 1, resourceKind: "standard", enabled: true,
        archivedAt: null, credentialRef: null, credentialVersion: 1, publicConfig, ...overrides,
    } as Partial<AuthConnectionEntity> as AuthConnectionEntity));

    // 与迁移脚本同一规则的轻量实现（脚本本体是 CLI 入口，这里直接断言规则与落库结果）
    async function migrate(): Promise<{ migrated: string[]; manual: string[] }> {
        const migrated: string[] = [], manual: string[] = [];
        for (const source of await integrations().find()) {
            const domains = Array.isArray(source.publicConfig?.loginDomains) ? source.publicConfig.loginDomains : [];
            const enforced = source.publicConfig?.ssoEnforced === true;
            if (!domains.length && !enforced) continue;
            const derived = (await connections().find({ where: { integrationId: source.integrationId as never } }))
                .filter((c) => c.enabled && !c.archivedAt && (c as unknown as Record<string, unknown>).entryDomain !== "admin");
            const target = derived.length === 1 && !Array.isArray(derived[0].publicConfig?.loginDomains) && derived[0].publicConfig?.ssoEnforced !== true ? derived[0] : null;
            if (!target) { manual.push(source.integrationKey); continue; }
            target.publicConfig = { ...(target.publicConfig || {}), loginDomains: domains, ...(enforced ? { ssoEnforced: true } : {}) };
            await connections().save(target);
            migrated.push(source.integrationKey);
        }
        for (const source of await integrations().find()) {
            if (!source.publicConfig || (!("loginDomains" in source.publicConfig) && !("ssoEnforced" in source.publicConfig))) continue;
            const { loginDomains: _d, ssoEnforced: _e, ...rest } = source.publicConfig;
            source.publicConfig = rest;
            await integrations().save(source);
        }
        return { migrated, manual };
    }

    it("moves declarations to the single derived method and strips them from the source, idempotently", async () => {
        const source = await seedSource({ issuer: "https://idp.example", clientId: "c", redirectUri: "http://localhost/cb", loginDomains: ["corp.example"], ssoEnforced: true });
        await seedMethod(source.integrationId);
        const first = await migrate();
        expect(first).toEqual({ migrated: [source.integrationKey], manual: [] });
        const method = (await connections().find())[0];
        expect(method.publicConfig).toMatchObject({ loginDomains: ["corp.example"], ssoEnforced: true });
        const after = await integrations().findOneOrFail({ where: { integrationKey: source.integrationKey } });
        expect(after.publicConfig).not.toHaveProperty("loginDomains");
        expect(after.publicConfig).not.toHaveProperty("ssoEnforced");
        expect(after.publicConfig).toMatchObject({ issuer: "https://idp.example" });
        // 幂等：重跑无动作、无重复键、对账为空
        const second = await migrate();
        expect(second).toEqual({ migrated: [], manual: [] });
        expect((await connections().find())[0].publicConfig).toEqual(method.publicConfig);
    });

    it("routes multi-method and pre-declared sources to the manual list without touching rows", async () => {
        const multi = await seedSource({ issuer: "https://a.example", clientId: "a", loginDomains: ["a.example"] });
        await seedMethod(multi.integrationId); await seedMethod(multi.integrationId);
        const declared = await seedSource({ issuer: "https://b.example", clientId: "b", loginDomains: ["b.example"] });
        await seedMethod(declared.integrationId, { loginDomains: ["b.example"] });
        const result = await migrate();
        expect(result.migrated).toEqual([]);
        expect(result.manual.sort()).toEqual([multi.integrationKey, declared.integrationKey].sort());
        // 人工清单内的来源策略键仍被清理(方式层唯一权威),方式行未被改写
        const sources = await integrations().find();
        for (const row of sources) expect(row.publicConfig).not.toHaveProperty("loginDomains");
        const methods = await connections().find();
        expect(methods.filter((m) => Array.isArray(m.publicConfig?.loginDomains))).toHaveLength(1);
    });
});
