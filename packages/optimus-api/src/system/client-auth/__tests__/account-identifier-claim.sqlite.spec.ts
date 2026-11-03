import "reflect-metadata";
import { MemoryCacheService } from "@mosaic-base/cache-contract";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { Connection, createConnection } from "typeorm";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { createHmac } from "crypto";
import { AccountIdentifierClaimService } from "../account-identifier-claim.service";
import { encryptIdentifierValue } from "../account-identifier-value";
import { AuthStateStoreService } from "../auth-state-store.service";
import { ContactVerificationSender } from "../contact-verification.sender";
import { UnconfiguredContactVerificationSender } from "../contact-verification.sender";
import { AuthAccountIdentifierEntity } from "../entities/auth-account-identifier.entity";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthIdentifierAuditEntity } from "../entities/auth-identifier-audit.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";

describe("AccountIdentifierClaimService SQLite binding", () => {
    let database: Connection;
    let secondDatabase: Connection | null;
    let temporaryDirectory: string;
    let service: AccountIdentifierClaimService;
    let state: AuthStateStoreService;
    let sender: ContactVerificationSender & { sent: Array<{ kind: string; to: string; code: string }>; notices: Array<{ kind: string; to: string; action: string }> };
    let userIds: string[];

    beforeEach(async () => {
        secondDatabase = null;
        process.env.DATABASE_PROVIDER = "sqlite";
        temporaryDirectory = mkdtempSync(join(tmpdir(), "auth-identifier-claim-"));
        process.env.SQLITE_DATABASE_PATH = join(temporaryDirectory, "claims.sqlite");
        database = await createConnection({
            ...createDatabaseConfig({ entities: [
                ClientUserEntity, AuthIdentityDomainEntity, AuthConnectionEntity, AuthExternalIdentityEntity,
                AuthRealmEntity, AuthRealmConnectionEntity, AuthAccountIdentifierEntity, AuthIdentifierAuditEntity,
                AuthProviderIntegrationEntity,
            ] }),
            name: `identifier-claim-${Date.now()}-${Math.random()}`,
        } as never);
        const domains = database.getRepository(AuthIdentityDomainEntity);
        const domain = await domains.save(domains.create({ domainKey: "claims-test", name: "Claims test", enabled: true }));
        const realms = database.getRepository(AuthRealmEntity);
        await realms.save(realms.create({ realmKey: "shop", identityDomainId: domain.identityDomainId, name: "Shop", enabled: true }));
        const users = database.getRepository(ClientUserEntity);
        const first = await users.save(users.create({ status: "active" as any, registerSource: "test" }));
        const second = await users.save(users.create({ status: "active" as any, registerSource: "test" }));
        userIds = [String(first.userId), String(second.userId)];
        sender = {
            sent: [],
            notices: [],
            isReady: () => true,
            send: async (input) => { sender.sent.push(input); },
            notify: async (input) => { sender.notices.push(input); },
        };
        state = new AuthStateStoreService(new MemoryCacheService());
        service = new AccountIdentifierClaimService(
            database.getRepository(AuthAccountIdentifierEntity),
            database.getRepository(AuthIdentifierAuditEntity),
            realms,
            users,
            state,
            { get: (key: string) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? Buffer.alloc(32, 7).toString("base64") : undefined } as any,
            sender,
            database.getRepository(AuthConnectionEntity),
        );
    });

    afterEach(async () => {
        if (secondDatabase?.isConnected) await secondDatabase.close();
        await database?.close();
        rmSync(temporaryDirectory, { recursive: true, force: true });
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    });

    it("rejects enforced-domain claims with ssoRequired before sender readiness (policy gate first)", async () => {
        // review C5 修正:策略门禁先于发信通道就绪——enforced 拒绝(403 ssoRequired)必须
        // 独立于基础设施状态可见,不被 503 掩盖。
        const connections = database.getRepository(AuthConnectionEntity);
        const corp = await connections.save(connections.create({ connectionKey: "corp-idp", displayName: "corp-idp", driverKey: "generic-oidc", methodKind: "federated", enabled: true,
            publicConfig: { loginDomains: ["corp.com"], ssoEnforced: true } }));
        // 发布到启用 client-app 入口(enforced map 只统计已发布方式,身份应用模型)
        const shopRealm = await database.getRepository(AuthRealmEntity).findOneOrFail({ where: { realmKey: "shop" } });
        await database.getRepository(AuthRealmConnectionEntity).save(database.getRepository(AuthRealmConnectionEntity).create({
            realmId: String(shopRealm.realmId), connectionId: String(corp.connectionId), enabled: true, isDefault: false, displayOrder: 0,
        }));
        (sender as any).isReady = () => false; // 发信通道不可用:仍必须先报策略拒绝
        await expect(service.begin(userIds[0], "shop", "email", "carol@corp.com")).rejects.toThrow("企业身份源");
        (sender as any).isReady = () => true;
    });

    it("keeps unverified claims out of login lookup and binds two proven emails to one user", async () => {
        const first = await service.begin(userIds[0], "shop", "email", "First@Example.com");
        expect(sender.sent[0].to).toBe("first@example.com");
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(0);
        await expect(service.confirm(userIds[0], "shop", first.claimId, "00000000" === sender.sent[0].code ? "11111111" : "00000000"))
            .rejects.toThrow("invalid or expired");
        await expect(service.confirm(userIds[0], "shop", first.claimId, sender.sent[0].code)).rejects.toThrow("invalid or expired");
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(0);

        const retry = await service.begin(userIds[0], "shop", "email", "First@Example.com");
        await service.confirm(userIds[0], "shop", retry.claimId, sender.sent[1].code);
        const second = await service.begin(userIds[0], "shop", "email", "second@example.com");
        await service.confirm(userIds[0], "shop", second.claimId, sender.sent[2].code);
        const rows = await database.getRepository(AuthAccountIdentifierEntity).find();
        expect(rows).toHaveLength(2);
        expect(rows.every((row) => String(row.userId) === userIds[0] && row.proofMethod === "email-code")).toBe(true);
        expect(rows.every((row) => row.encryptedValue?.startsWith("v1:") && !row.encryptedValue.includes("example.com"))).toBe(true);
        expect(await database.getRepository(ClientUserEntity).count()).toBe(2);
    });

    it("allows at most one owner when two users confirm the same phone", async () => {
        secondDatabase = await createConnection({
            type: "better-sqlite3",
            database: process.env.SQLITE_DATABASE_PATH,
            entities: [ClientUserEntity, AuthIdentityDomainEntity, AuthConnectionEntity, AuthExternalIdentityEntity, AuthRealmEntity, AuthRealmConnectionEntity, AuthAccountIdentifierEntity, AuthIdentifierAuditEntity, AuthProviderIntegrationEntity],
            synchronize: false,
            name: `identifier-claim-second-${Date.now()}-${Math.random()}`,
        });
        const otherService = new AccountIdentifierClaimService(
            secondDatabase.getRepository(AuthAccountIdentifierEntity),
            secondDatabase.getRepository(AuthIdentifierAuditEntity),
            secondDatabase.getRepository(AuthRealmEntity),
            secondDatabase.getRepository(ClientUserEntity),
            state,
            { get: (key: string) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? Buffer.alloc(32, 7).toString("base64") : undefined } as any,
            sender,
            database.getRepository(AuthConnectionEntity),
        );
        const first = await service.begin(userIds[0], "shop", "phone", "+1 415 555 0100");
        const second = await otherService.begin(userIds[1], "shop", "phone", "+14155550100");
        const results = await Promise.allSettled([
            service.confirm(userIds[0], "shop", first.claimId, sender.sent[0].code),
            otherService.confirm(userIds[1], "shop", second.claimId, sender.sent[1].code),
        ]);
        expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
        const rejected = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
        expect(rejected?.reason).toEqual(expect.objectContaining({ status: 409 }));
        const rows = await database.getRepository(AuthAccountIdentifierEntity).find();
        expect(rows).toHaveLength(1);
        expect([userIds[0], userIds[1]]).toContain(String(rows[0].userId));
    });

    it("does not let another session consume a claim or bind its alias", async () => {
        const claim = await service.begin(userIds[0], "shop", "email", "private@example.com");
        await expect(service.confirm(userIds[1], "shop", claim.claimId, sender.sent[0].code)).rejects.toThrow("invalid or expired");
        await expect(service.confirm(userIds[0], "shop", claim.claimId, sender.sent[0].code)).rejects.toThrow("invalid or expired");
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(0);
    });

    it("keeps the public claim path unavailable without a configured delivery sender", async () => {
        const unavailable = new AccountIdentifierClaimService(
            database.getRepository(AuthAccountIdentifierEntity),
            database.getRepository(AuthIdentifierAuditEntity),
            database.getRepository(AuthRealmEntity),
            database.getRepository(ClientUserEntity),
            state,
            { get: () => undefined } as any,
            new UnconfiguredContactVerificationSender(),
            database.getRepository(AuthConnectionEntity),
        );
        await expect(unavailable.begin(userIds[0], "shop", "email", "test@example.com"))
            .rejects.toThrow("Contact verification is unavailable");
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(0);
    });

    it("removes an old email from login lookup after fresh-account unbinding and preserves audit", async () => {
        const claim = await service.begin(userIds[0], "shop", "email", "owner@example.com");
        await service.confirm(userIds[0], "shop", claim.claimId, sender.sent[0].code);
        const backup = await service.begin(userIds[0], "shop", "email", "backup@example.com");
        await service.confirm(userIds[0], "shop", backup.claimId, sender.sent[1].code);
        const listed = await service.listCurrent(userIds[0], "shop");
        expect(listed).toContainEqual(expect.objectContaining({ kind: "email", maskedValue: "o***@example.com" }));
        const oldId = listed.find((row) => row.maskedValue === "o***@example.com")!.id;
        await expect(service.unbind(userIds[0], "shop", oldId, new Date(Date.now() - 60 * 60 * 1000)))
            .rejects.toThrow("Fresh account authentication");
        expect(sender.notices).toHaveLength(0);
        await service.unbind(userIds[0], "shop", oldId, new Date());
        expect(sender.notices).toEqual([{ kind: "email", to: "owner@example.com", action: "unbind" }]);
        expect((await service.listCurrent(userIds[0], "shop")).map((row) => row.maskedValue)).toEqual(["b***@example.com"]);
        expect((await database.getRepository(AuthIdentifierAuditEntity).find()).map((row) => row.action)).toEqual(["bound", "bound", "unbound"]);
        await expect(service.unbind(userIds[0], "shop", (await service.listCurrent(userIds[0], "shop"))[0].id, new Date()))
            .rejects.toThrow("At least one login method must remain");
    });

    it("atomically replaces a proven phone without letting another authenticated user seize it", async () => {
        const first = await service.begin(userIds[0], "shop", "phone", "+14155550100");
        await service.confirm(userIds[0], "shop", first.claimId, sender.sent[0].code);
        const oldId = (await service.listCurrent(userIds[0], "shop"))[0].id;
        const second = await service.begin(userIds[0], "shop", "phone", "+14155550101");
        await service.confirm(userIds[0], "shop", second.claimId, sender.sent[1].code, { replaceIdentifierId: oldId, authenticatedAt: new Date() });
        const rows = await database.getRepository(AuthAccountIdentifierEntity).find();
        expect(rows).toHaveLength(1);
        expect((await service.listCurrent(userIds[0], "shop"))[0].maskedValue).toBe("+14***0101");
        expect(sender.notices).toEqual([{ kind: "phone", to: "+14155550100", action: "replace" }]);
        expect((await database.getRepository(AuthIdentifierAuditEntity).find()).map((row) => row.action)).toEqual(["bound", "bound", "replaced"]);
        const claimed = await service.begin(userIds[1], "shop", "phone", "+14155550101");
        await expect(service.confirm(userIds[1], "shop", claimed.claimId, sender.sent[2].code)).rejects.toThrow("Identifier is unavailable");
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(1);
        expect(String((await database.getRepository(AuthAccountIdentifierEntity).find())[0].userId)).toBe(userIds[0]);
    });

    it("records an occupied-number dispute without transferring ownership or exposing the number", async () => {
        const claim = await service.begin(userIds[0], "shop", "phone", "+14155550100");
        await service.confirm(userIds[0], "shop", claim.claimId, sender.sent[0].code);
        expect(await service.openDispute(userIds[1], "shop", "phone", "+14155550100")).toEqual({ submitted: true });
        const disputes = await service.listDisputes();
        expect(disputes).toEqual([expect.objectContaining({ actorUserId: userIds[1], ownerUserId: userIds[0], kind: "phone", status: "open" })]);
        expect(JSON.stringify(disputes)).not.toContain("+14155550100");
        expect(String((await database.getRepository(AuthAccountIdentifierEntity).find())[0].userId)).toBe(userIds[0]);
        await service.reviewDispute(String(disputes[0].id), "admin-1", "manual-recovery-required");
        await expect(service.reviewDispute(String(disputes[0].id), "admin-2", "no-transfer")).rejects.toThrow("already reviewed");
        expect(await service.listDisputes()).toEqual([expect.objectContaining({ status: "reviewed", decision: "manual-recovery-required" })]);
        expect(String((await database.getRepository(AuthAccountIdentifierEntity).find())[0].userId)).toBe(userIds[0]);
    });

    it("refuses to bind or replace an email on an enforced login domain", async () => {
        const connections = database.getRepository(AuthConnectionEntity);
        const corp = await connections.save(connections.create({ connectionKey: "corp-idp", driverKey: "generic-oidc", methodKind: "federated", enabled: true,
            publicConfig: { loginDomains: ["corp.com"], ssoEnforced: true } }));
        // D10:enforced 只统计已发布到启用中入口的方式——补发布记录
        const shopRealm = await database.getRepository(AuthRealmEntity).findOneOrFail({ where: { realmKey: "shop" } });
        await database.getRepository(AuthRealmConnectionEntity).save(database.getRepository(AuthRealmConnectionEntity).create({
            realmId: String(shopRealm.realmId), connectionId: String(corp.connectionId), enabled: true, isDefault: false, displayOrder: 0,
        }));
        // begin 直接拒绝,不发送验证码
        await expect(service.begin(userIds[0], "shop", "email", "alice@corp.com")).rejects.toThrow("企业身份源登录");
        expect(sender.sent).toHaveLength(0);
        // confirm 路径(写入前最后一道判定):直接注入待领 claim,同样被拒且不写标识
        const realm = await database.getRepository(AuthRealmEntity).findOne({ where: { realmKey: "shop" } });
        const claimId = "11111111-2222-3333-4444-555555555555";
        const code = "12345678";
        const key = Buffer.alloc(32, 7);
        await state.putIdentifierClaim(claimId, {
            realmKey: "shop", identityDomainId: String(realm!.identityDomainId), userId: userIds[0], kind: "email",
            lookupDigest: createHmac("sha256", key).update("optimus-local-identifier-v1:email:alice@corp.com").digest("hex"),
            encryptedValue: encryptIdentifierValue(key, "alice@corp.com"),
            codeDigest: createHmac("sha256", key).update(`identifier-claim-v1:${claimId}:${code}`).digest("hex"),
        } as never, 300);
        await expect(service.confirm(userIds[0], "shop", claimId, code)).rejects.toThrow("企业身份源登录");
        expect(await database.getRepository(AuthAccountIdentifierEntity).count()).toBe(0);
        // 非 enforced 域名不受影响
        await expect(service.begin(userIds[0], "shop", "email", "person@example.com")).resolves.toMatchObject({ claimId: expect.any(String) });
    });

    it("enforces the constraint at identity level across applications (D10): a partner-app declaration still blocks client-app realm claims", async () => {
        // review H1 裁定(D10):账号目录全局共享,按应用收敛的强制可被换应用入口绕过。
        // 域名只被 partner-app 的方式声明 enforced、client-app(shop)无任何声明:换绑仍须拒绝。
        const connections = database.getRepository(AuthConnectionEntity);
        const partnerMethod = await connections.save(connections.create({ connectionKey: "partner-corp", driverKey: "generic-oidc", methodKind: "federated", enabled: true,
            publicConfig: { loginDomains: ["corp.com"], ssoEnforced: true } }));
        const domain = await database.getRepository(AuthIdentityDomainEntity).findOneOrFail({ where: {} });
        const partnerRealm = await database.getRepository(AuthRealmEntity).save(database.getRepository(AuthRealmEntity).create({
            realmKey: "partner", identityDomainId: domain.identityDomainId, name: "Partner", enabled: true,
            applicationKey: "partner-app", publicConfig: {},
        } as never) as unknown as AuthRealmEntity);
        await database.getRepository(AuthRealmConnectionEntity).save(database.getRepository(AuthRealmConnectionEntity).create({
            realmId: String(partnerRealm.realmId), connectionId: String(partnerMethod.connectionId), enabled: true, isDefault: true, displayOrder: 0,
        } as never));
        await expect(service.begin(userIds[0], "shop", "email", "carol@corp.com")).rejects.toThrow("企业身份源登录");
        await expect(service.begin(userIds[0], "shop", "email", "person@example.com")).resolves.toMatchObject({ claimId: expect.any(String) });
    });

    it("releases enforcement when the declaring method's integration source is disabled (M4)", async () => {
        // spec「来源停用时其派生方式不参与路由与强制」:来源停用后 enforced 声明不再生效,
        // 域名可正常换绑——否则强制仍在而唯一正确入口点不进去,该域名全员锁死。
        const integrations = database.getRepository(AuthProviderIntegrationEntity);
        const integration = await integrations.save(integrations.create({ integrationKey: "corp-src", providerKind: "oidc", displayName: "Corp", enabled: true } as never) as unknown as AuthProviderIntegrationEntity);
        const connections = database.getRepository(AuthConnectionEntity);
        const corp = await connections.save(connections.create({ connectionKey: "corp-idp", driverKey: "generic-oidc", methodKind: "federated", enabled: true,
            integrationId: String(integration.integrationId), publicConfig: { loginDomains: ["corp.com"], ssoEnforced: true } }));
        const shopRealm = await database.getRepository(AuthRealmEntity).findOneOrFail({ where: { realmKey: "shop" } });
        await database.getRepository(AuthRealmConnectionEntity).save(database.getRepository(AuthRealmConnectionEntity).create({
            realmId: String(shopRealm.realmId), connectionId: String(corp.connectionId), enabled: true, isDefault: false, displayOrder: 0,
        }));
        // 来源启用中:强制生效
        await expect(service.begin(userIds[0], "shop", "email", "carol@corp.com")).rejects.toThrow("企业身份源登录");
        // 来源停用:派生方式的声明不参与强制,claim 释放
        integration.enabled = false;
        await integrations.save(integration);
        await expect(service.begin(userIds[0], "shop", "email", "carol@corp.com")).resolves.toMatchObject({ claimId: expect.any(String) });
    });
});
