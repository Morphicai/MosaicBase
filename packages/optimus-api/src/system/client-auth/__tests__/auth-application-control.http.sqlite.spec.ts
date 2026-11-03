import "reflect-metadata";
import { createConnection, Connection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { AuthApplicationEntity } from "../entities/auth-application.entity";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { AuthControlPlaneService } from "../auth-control-plane.service";

/**
 * 2.2a 应用注册与发布关系验收（identity-application-model）：
 * 新增应用零代码分支;发布关系经 Realm 绑定读出;能力引用限注册表内泳道。
 */
describe("Application 注册与发布关系（HTTP 语义的服务层验收）", () => {
    let database: Connection;
    let control: AuthControlPlaneService;
    const audits: any[] = [];

    beforeEach(async () => {
        process.env.DATABASE_PROVIDER = "sqlite"; process.env.SQLITE_DATABASE_PATH = ":memory:";
        database = await createConnection({
            ...createDatabaseConfig({
                entities: [AuthApplicationEntity, AuthConnectionEntity, AuthRealmEntity, AuthRealmConnectionEntity, AuthIdentityDomainEntity, AuthExternalIdentityEntity, AuthProviderIntegrationEntity, ClientUserEntity],
                synchronize: true,
            }),
            name: "apps-" + Math.random(),
        } as never);
        audits.length = 0;
        const repo = <T>(entity: never) => database.getRepository<T>(entity);
        control = new AuthControlPlaneService(
            repo(AuthConnectionEntity as never), repo(AuthRealmEntity as never), repo(AuthRealmConnectionEntity as never), repo(AuthIdentityDomainEntity as never),
            { findOne: async () => null } as never,
            { createLog: async (entry: never) => { audits.push(entry); } } as never,
            { revokeByRealmConnection: async () => undefined, revokeByConnection: async () => undefined } as never,
            { resolve: async () => ({}) } as never,
            { has: () => true } as never,
            { check: async () => ({ configuration: "passed", signIn: "passed" }), resolve: async () => ({}), describePublicMethod: async () => ({ kind: "federated", mode: "redirect" }) } as never,
            { invalidate: async () => undefined } as never,
        );
        // 播种内置应用(等价迁移 1793020000000 的种子)
        const apps = repo(AuthApplicationEntity as never) as import("typeorm").Repository<AuthApplicationEntity>;
        await apps.save(apps.create({ applicationKey: "client-app", name: "站点", sessionIssuerRef: "client-session", completionPolicyRef: "client-jit", enabled: true }));
        await apps.save(apps.create({ applicationKey: "admin-app", name: "管理后台", sessionIssuerRef: "admin-ticket", completionPolicyRef: "admin-prebind", enabled: true }));
    });
    afterEach(async () => { await database.close(); delete process.env.DATABASE_PROVIDER; delete process.env.SQLITE_DATABASE_PATH; });

    it("registers a third application with no enum or code branching, audited", async () => {
        const created = await control.createApplication({
            applicationKey: "partner-console", name: "合作伙伴控制台",
            sessionIssuerRef: "admin-ticket", completionPolicyRef: "admin-prebind",
        }, "admin-1");
        expect(created).toMatchObject({ applicationKey: "partner-console", sessionIssuerRef: "admin-ticket", completionPolicyRef: "admin-prebind" });
        expect(audits[0]).toMatchObject({ module: "auth-control", action: "create_application", userId: "admin-1" });
        // 重复 key 冲突;未知泳道 fail-closed
        await expect(control.createApplication({ applicationKey: "partner-console", name: "x", sessionIssuerRef: "admin-ticket", completionPolicyRef: "admin-prebind" })).rejects.toThrow("already exists");
        await expect(control.createApplication({ applicationKey: "evil", name: "x", sessionIssuerRef: "custom-issuer", completionPolicyRef: "admin-prebind" })).rejects.toThrow("未知会话签发器");
        await expect(control.createApplication({ applicationKey: "evil2", name: "x", sessionIssuerRef: "admin-ticket", completionPolicyRef: "custom-policy" })).rejects.toThrow("未知完成策略");
    });

    it("rejects contradictory capability ref combinations at registration (review M1)", async () => {
        // 两个 ref 各自合法但组合矛盾(完成泳道产出的会话类型对不上签发器)——注册时即拒,
        // 不留到登录时才暴露为「引用存在但形同虚设」。
        await expect(control.createApplication({ applicationKey: "evil3", name: "x", sessionIssuerRef: "admin-ticket", completionPolicyRef: "client-jit" }))
            .rejects.toThrow("只能搭配会话签发器 client-session");
        await expect(control.createApplication({ applicationKey: "evil4", name: "x", sessionIssuerRef: "client-session", completionPolicyRef: "admin-prebind" }))
            .rejects.toThrow("只能搭配会话签发器 admin-ticket");
    });

    it("reads applications with their realms and published methods (publish relation, D9)", async () => {
        const domains = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domains.save(domains.create({ domainKey: "members", name: "Members", enabled: true }));
        await control.createApplication({ applicationKey: "partner-console", name: "合作伙伴控制台", sessionIssuerRef: "client-session", completionPolicyRef: "client-jit" });
        await control.createRealm({ realmKey: "partner", name: "Partner", identityDomainId: String(domain.identityDomainId) } as never);
        await database.getRepository(AuthRealmEntity).update({ realmKey: "partner" }, { applicationKey: "partner-console" });
        const method = await control.createConnection({ connectionKey: "kc-partner", driverKey: "generic-oidc",
            publicConfig: { issuer: "https://idp.example", clientId: "c", redirectUri: "https://app.example/cb" } } as never);
        await control.bindConnection("partner", { connectionId: String(method.connectionId), enabled: true } as never);

        const applications = await control.listApplications();
        const partner = applications.find((row) => row.applicationKey === "partner-console") as never as Record<string, any>;
        expect(partner.realms).toEqual([expect.objectContaining({ realmKey: "partner" })]);
        expect(partner.methods).toEqual([expect.objectContaining({ connectionKey: "kc-partner", realmKey: "partner", enabled: true })]);
        // 内置应用在目录中,无发布关系时方法列表为空
        const client = applications.find((row) => row.applicationKey === "client-app") as never as Record<string, any>;
        expect(client.methods).toEqual([]);
    });
});
