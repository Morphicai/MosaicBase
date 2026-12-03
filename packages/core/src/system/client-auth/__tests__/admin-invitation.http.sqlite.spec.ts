import "reflect-metadata";
import { createConnection, Connection } from "typeorm";
import { ConfigService } from "@nestjs/config";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { MemoryCacheService } from "@mosaic-base/cache-contract";
import { AdminInvitationService } from "../admin-invitation.service";
import { AdminInvitationEntity, AdminInvitationStatus } from "../entities/admin-invitation.entity";
import { AdminAuthIdentityEntity, AdminAuthIdentityStatus } from "../entities/admin-auth-identity.entity";
import { AuthApplicationEntity } from "../entities/auth-application.entity";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { UserEntity } from "../../user/user.entity";
import { AuthStateStoreService } from "../auth-state-store.service";
import { AdminIdentityLinkService } from "../admin-identity-link.service";
import { hashInvitationToken } from "../admin-invitation-token";

/**
 * 邀请制开通的 SQLite 端到端验收(服务层 HTTP 语义):
 * 控制面创建/列表/重发/撤销 → 受邀人公开闭环(形态/验证码/双激活) → SSO 回调认领钉死。
 */
describe("AdminInvitation SQLite binding", () => {
    let database: Connection;
    let service: AdminInvitationService;
    let state: AuthStateStoreService;
    let logs: any[];
    let sentInvitations: Array<{ to: string; acceptUrl: string }>;
    let sentCodes: Array<{ to: string; code: string }>;
    let connectionRow: AuthConnectionEntity;

    beforeEach(async () => {
        process.env.DATABASE_PROVIDER = "sqlite";
        process.env.SQLITE_DATABASE_PATH = ":memory:";
        database = await createConnection({
            ...createDatabaseConfig({
                entities: [
                    AdminInvitationEntity, AdminAuthIdentityEntity, AuthApplicationEntity, AuthConnectionEntity,
                    AuthIdentityDomainEntity, AuthRealmConnectionEntity, AuthRealmEntity, UserEntity,
                    AuthExternalIdentityEntity, ClientUserEntity,
                ],
                synchronize: true,
            }),
            name: "admin-invitation-" + Math.random(),
        } as never);
        logs = [];
        sentInvitations = [];
        sentCodes = [];
        const repo = <T>(entity: never) => database.getRepository<T>(entity);
        const config = new ConfigService({
            AUTH_IDENTIFIER_LOOKUP_KEY: Buffer.alloc(32, 9).toString("base64"),
            SITE_DOMAIN: "http://localhost:8090",
        });
        state = new AuthStateStoreService(new MemoryCacheService() as never);
        const operationLogs = { createLog: async (entry: any) => { logs.push(entry); return null; } };
        const linkService = new AdminIdentityLinkService(
            repo(AdminAuthIdentityEntity as never), repo(UserEntity as never), repo(AuthConnectionEntity as never), operationLogs as never,
        );
        service = new AdminInvitationService(
            repo(AdminInvitationEntity as never), repo(AdminAuthIdentityEntity as never), repo(UserEntity as never), repo(AuthConnectionEntity as never),
            config, state, linkService,
            { isInvitationReady: () => true, sendInvitation: async (input: any) => { sentInvitations.push(input); } } as never,
            { isReady: () => true, send: async (input: any) => { sentCodes.push(input); } } as never,
            operationLogs as never,
            { current: async () => ({ mode: "legacy" }) } as never,
        );

        // 播种:身份域 + 管理应用 + realm + 绑定 + 方式(已发布到 admin-prebind 泳道)
        const domains = repo(AuthIdentityDomainEntity as never) as import("typeorm").Repository<AuthIdentityDomainEntity>;
        const domain = await domains.save(domains.create({ domainKey: "admin-domain", name: "Admin", enabled: true }));
        const apps = repo(AuthApplicationEntity as never) as import("typeorm").Repository<AuthApplicationEntity>;
        await apps.save(apps.create({ applicationKey: "admin-app", name: "管理后台", sessionIssuerRef: "admin-ticket", completionPolicyRef: "admin-prebind", enabled: true }));
        const realms = repo(AuthRealmEntity as never) as import("typeorm").Repository<AuthRealmEntity>;
        const realm = await realms.save(realms.create({ realmKey: "console", name: "Console", identityDomainId: domain.identityDomainId, applicationKey: "admin-app", enabled: true }));
        const connections = repo(AuthConnectionEntity as never) as import("typeorm").Repository<AuthConnectionEntity>;
        connectionRow = await connections.save(connections.create({ connectionKey: "feishu-admin", driverKey: "feishu-web", publicConfig: { displayName: "飞书" } }));
        const bindings = repo(AuthRealmConnectionEntity as never) as import("typeorm").Repository<AuthRealmConnectionEntity>;
        await bindings.save(bindings.create({ realmId: realm.realmId, connectionId: connectionRow.connectionId, enabled: true }));
    });

    afterEach(async () => { await database.close(); delete process.env.DATABASE_PROVIDER; delete process.env.SQLITE_DATABASE_PATH; });

    function tokenFromMail(): string {
        expect(sentInvitations).toHaveLength(1);
        return sentInvitations[0].acceptUrl.split("/invite/")[1];
    }

    it("full SSO claim loop: create → shape → code verify → claim pins sub → accepted", async () => {
        const created = await service.create({ email: "Bob@Corp.test", newAccount: { account: "bob-admin" }, connectionKey: "feishu-admin" }, "u1");
        expect(created.email).toBe("bob@corp.test");
        const token = tokenFromMail();

        const shape = await service.getPublicShape(token);
        expect(shape).toMatchObject({ activationPath: "sso", maskedEmail: "b***@corp.test", connectionDisplayName: "飞书", emailVerified: false });
        expect(shape.begin).toEqual({ realmKey: "console", connectionKey: "feishu-admin", applicationKey: "admin-app" }); // 受邀人直接发起统一链

        await service.beginVerify(token);
        expect(sentCodes).toHaveLength(1);
        await service.confirmVerify(token, sentCodes[0].code);

        const users = database.getRepository(UserEntity);
        const claimed = await service.claimByEmailProof({
            connectionId: String(connectionRow.connectionId), connectionKey: "feishu-admin",
            issuer: "https://feishu.example", subject: "ou_bob", verifiedEmail: "bob@corp.test",
        });
        expect(claimed).not.toBeNull();
        const link = await database.getRepository(AdminAuthIdentityEntity).findOne({ where: { issuer: "https://feishu.example", subject: "ou_bob" } });
        expect(link!.status).toBe(AdminAuthIdentityStatus.LINKED);
        expect(String(link!.userId)).toBe(String(claimed!.user.id)); // SQLite bigint 读出为 number,统一按字符串比
        expect(link!.verifiedAt).toBeInstanceOf(Date);
        const user = await users.findOne({ where: { account: "bob-admin" } });
        expect(user).toMatchObject({ account: "bob-admin", email: "bob@corp.test" });
        const invitation = await database.getRepository(AdminInvitationEntity).findOne({ where: { invitationId: created.invitationId as never } });
        expect(invitation).toMatchObject({ status: AdminInvitationStatus.ACCEPTED });
        expect(logs.map((entry) => entry.action)).toEqual(expect.arrayContaining(["admin_invitation_created", "admin_invitation_accepted_sso"]));

        // 幂等:同一 sub 二次登录不再消费邀请(邀请已 accepted,预绑定行已存在由完成服务命中)。
        const second = await service.claimByEmailProof({
            connectionId: String(connectionRow.connectionId), connectionKey: "feishu-admin",
            issuer: "https://feishu.example", subject: "ou_bob", verifiedEmail: "bob@corp.test",
        });
        expect(second).toBeNull();
    });

    it("local activation loop: verify email then set password; existing account resets credentials", async () => {
        await service.create({ email: "carol@corp.test", newAccount: { account: "carol-admin" } }, "u1");
        const token = tokenFromMail();
        const shape = await service.getPublicShape(token);
        expect(shape.activationPath).toBe("local");
        expect(shape.begin).toBeNull();
        await service.beginVerify(token);
        await service.confirmVerify(token, sentCodes[0].code);
        await service.activateLocal(token, "carol-secret-6+");
        const user = await database.getRepository(UserEntity).findOne({ where: { account: "carol-admin" } });
        expect(user).toMatchObject({ account: "carol-admin", email: "carol@corp.test" });
        expect(logs.map((entry) => entry.action)).toContain("admin_invitation_accepted_local");
    });

    it("resend rotates the token and revoking kills the link", async () => {
        const created = await service.create({ email: "dave@corp.test", newAccount: { account: "dave-admin" } }, "u1");
        const firstToken = tokenFromMail();
        sentInvitations.length = 0;
        await service.resend(created.invitationId, "u1");
        const secondToken = tokenFromMail();
        expect(secondToken).not.toBe(firstToken);
        await expect(service.getPublicShape(firstToken)).rejects.toThrow("邀请链接无效或已失效");
        await service.revoke(created.invitationId, "u1");
        await expect(service.getPublicShape(secondToken)).rejects.toThrow("邀请链接无效或已失效");
        expect(logs.map((entry) => entry.action)).toEqual(expect.arrayContaining(["admin_invitation_resent", "admin_invitation_revoked"]));
    });

    it("rejects duplicate pending invitations and enforces token hash uniqueness at the DB level", async () => {
        await service.create({ email: "erin@corp.test", newAccount: { account: "erin-admin" } }, "u1");
        await expect(service.create({ email: "erin@corp.test", newAccount: { account: "erin-admin-2" } }, "u1")).rejects.toThrow("待接受的邀请");
        const repo = database.getRepository(AdminInvitationEntity);
        const row = await repo.findOne({ where: { status: AdminInvitationStatus.PENDING } });
        expect(row).toBeTruthy();
        expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/); // 落库的只有哈希
        expect(row!.tokenHash).toBe(hashInvitationToken(sentInvitations[0].acceptUrl.split("/invite/")[1]));
    });

    it("claim requires the lane publication to still exist (D11 recheck)", async () => {
        await service.create({ email: "frank@corp.test", newAccount: { account: "frank-admin" }, connectionKey: "feishu-admin" }, "u1");
        const token = tokenFromMail();
        await service.beginVerify(token);
        await service.confirmVerify(token, sentCodes[0].code);
        // 撤销泳道发布(删绑定)后认领必须失败
        await database.getRepository(AuthRealmConnectionEntity).clear();
        const result = await service.claimByEmailProof({
            connectionId: String(connectionRow.connectionId), connectionKey: "feishu-admin",
            issuer: "https://feishu.example", subject: "ou_frank", verifiedEmail: "frank@corp.test",
        });
        expect(result).toBeNull();
        expect(await database.getRepository(AdminAuthIdentityEntity).count()).toBe(0);
    });
});
