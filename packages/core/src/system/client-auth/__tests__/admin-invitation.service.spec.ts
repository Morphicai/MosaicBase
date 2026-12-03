import { ConfigService } from "@nestjs/config";
import { AdminInvitationService } from "../admin-invitation.service";
import { AdminInvitationEntity, AdminInvitationStatus } from "../entities/admin-invitation.entity";
import { AdminAuthIdentityEntity } from "../entities/admin-auth-identity.entity";
import { UserEntity } from "../../user/user.entity";
import { AuthApplicationEntity } from "../entities/auth-application.entity";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { generateInvitationToken, hashInvitationToken } from "../admin-invitation-token";

const LOOKUP_KEY_B64 = Buffer.alloc(32, 7).toString("base64");

interface Fixture {
    service: AdminInvitationService;
    invitations: any[];
    links: any[];
    users: any[];
    connections: any[];
    bindings: any[];
    realms: any[];
    applications: any[];
    logs: any[];
    sentInvitations: Array<{ to: string; acceptUrl: string }>;
    sentCodes: Array<{ to: string; code: string }>;
    challenges: Map<string, any>;
    adminIdentityLinks: any;
    invitationSender: any;
}

function setup(overrides?: { senderReady?: boolean; codeSenderReady?: boolean }): Fixture {
    const invitations: any[] = [];
    const links: any[] = [];
    const users: any[] = [];
    const connections: any[] = [];
    const logs: any[] = [];
    const sentInvitations: Array<{ to: string; acceptUrl: string }> = [];
    const sentCodes: Array<{ to: string; code: string }> = [];
    const challenges = new Map<string, any>();
    let invitationSeq = 0;
    let userSeq = 100;

    const matchWhere = (rows: any[], where: any) => rows.find((row) => Object.entries(where ?? {}).every(([key, value]) => String(row[key]) === String(value)));
    const filterRows = (rows: any[], where: any) => rows.filter((row) => Object.entries(where ?? {}).every(([key, value]) => {
        const rowValue = row[key];
        if (value && typeof value === "object" && "_value" in value) return (value._value as any[]).map(String).includes(String(rowValue));
        return String(rowValue) === String(value);
    }));

    const repoFor = (entity: any, rows: any[], seq: () => number): any => ({
        findOne: jest.fn(async ({ where }: any = {}) => matchRows(rows, where) ?? null),
        find: jest.fn(async ({ where }: any = {}) => {
            if (!where) return [...rows];
            if (Array.isArray(where)) return where.map((w) => filterRows(rows, w)).flat();
            return filterRows(rows, where);
        }),
        count: jest.fn(async ({ where }: any = {}) => filterRows(rows, where).length),
        create: jest.fn((raw: any) => ({ ...raw })),
        save: jest.fn(async (raw: any) => {
            const row = { ...raw };
            if (entity === AdminInvitationEntity && !row.invitationId) row.invitationId = String(++invitationSeq);
            if (entity === UserEntity && !row.id) row.id = String(++userSeq);
            if (entity === AdminAuthIdentityEntity && !row.adminIdentityId) row.adminIdentityId = String(links.length + 1);
            const existing = rows.find((item) => (row.invitationId && item.invitationId === row.invitationId) || (row.id && item.id === row.id) || (row.adminIdentityId && item.adminIdentityId === row.adminIdentityId));
            if (existing) Object.assign(existing, row); else rows.push(row);
            return row;
        }),
        update: jest.fn(async (criteria: any, patch: any) => {
            const row = matchRows(rows, criteria);
            if (row) Object.assign(row, patch);
            return { affected: row ? 1 : 0 };
        }),
    });
    const matchRows = (rows: any[], where: any) => filterRows(rows, where)[0];

    const bindings: any[] = [];
    const realms: any[] = [];
    const applications: any[] = [];
    const repos = new Map<any, any>([
        [AdminInvitationEntity, repoFor(AdminInvitationEntity, invitations, () => ++invitationSeq)],
        [AdminAuthIdentityEntity, repoFor(AdminAuthIdentityEntity, links, () => links.length + 1)],
        [UserEntity, repoFor(UserEntity, users, () => ++userSeq)],
        [AuthConnectionEntity, repoFor(AuthConnectionEntity, connections, () => 0)],
        [AuthRealmConnectionEntity, repoFor(AuthRealmConnectionEntity, bindings, () => 0)],
        [AuthRealmEntity, repoFor(AuthRealmEntity, realms, () => 0)],
        [AuthApplicationEntity, repoFor(AuthApplicationEntity, applications, () => 0)],
    ]);
    const manager: any = {
        connection: { options: { type: "postgres" } },
        transaction: async (work: any) => work(manager),
        getRepository: (entity: any) => repos.get(entity),
    };
    repos.get(AdminInvitationEntity).manager = manager;
    repos.get(AuthConnectionEntity).manager = manager;
    // beginParams/lane 判定触及的 realm/binding/application 仓库:默认空集(未发布),
    // 由各用例按需覆盖 connections.manager.getRepository 的返回。

    const config = new ConfigService({ AUTH_IDENTIFIER_LOOKUP_KEY: LOOKUP_KEY_B64, SITE_DOMAIN: "http://localhost:8090" });
    const state: any = {
        putChallenge: jest.fn(async (id: string, payload: any) => { challenges.set(id, payload); return true; }),
        getChallenge: jest.fn(async (id: string) => challenges.get(id) ?? null),
        setChallenge: jest.fn(async (id: string, payload: any) => { challenges.set(id, payload); }),
        discardChallenge: jest.fn(async (id: string) => { challenges.delete(id); }),
        incrementRateLimit: jest.fn(async () => 1),
    };
    const adminIdentityLinks = { isPublishedToPrebindLane: jest.fn(async () => true) };
    const invitationSender = {
        isInvitationReady: jest.fn(() => overrides?.senderReady !== false),
        sendInvitation: jest.fn(async (input: { to: string; acceptUrl: string }) => { sentInvitations.push(input); }),
    };
    const codeSender = {
        isReady: jest.fn(() => overrides?.codeSenderReady !== false),
        send: jest.fn(async (input: { to: string; code: string }) => { sentCodes.push(input); }),
    };
    const operationLogs = { createLog: jest.fn(async (entry: any) => { logs.push(entry); return null; }) };

    const service = new AdminInvitationService(
        repos.get(AdminInvitationEntity), repos.get(AdminAuthIdentityEntity), repos.get(UserEntity), repos.get(AuthConnectionEntity),
        config, state, adminIdentityLinks as any, invitationSender, codeSender, operationLogs as any,
        { current: async () => ({ mode: "legacy" }) } as never,
    );
    return { service, invitations, links, users, connections, bindings, realms, applications, logs, sentInvitations, sentCodes, challenges, adminIdentityLinks, invitationSender };
}

function seedConnection(fx: Fixture): any {
    const connection = { connectionId: "c1", connectionKey: "feishu-admin", driverKey: "feishu-web", archivedAt: null, publicConfig: { displayName: "飞书" } };
    fx.connections.push(connection);
    fx.bindings.push({ realmId: "r1", connectionId: "c1", enabled: true });
    fx.realms.push({ realmId: "r1", realmKey: "console", applicationKey: "admin-app", enabled: true });
    fx.applications.push({ applicationKey: "admin-app", completionPolicyRef: "admin-prebind", enabled: true });
    return connection;
}

function pendingInvitation(fx: Fixture, overrides?: Partial<any>): { row: any; token: string } {
    const { token, tokenHash } = generateInvitationToken();
    const row = {
        invitationId: String(fx.invitations.length + 1),
        emailDigest: digestOf("bob@corp.test"),
        emailCiphertext: cipherOf("bob@corp.test"),
        lookupKeyVersion: 1,
        targetUserId: null,
        newAccountProfile: { account: "bob-admin" },
        connectionId: "c1",
        tokenHash,
        status: AdminInvitationStatus.PENDING,
        expiresAt: new Date(Date.now() + 3600_000),
        emailVerifiedAt: null,
        acceptedAt: null,
        createdBy: "u1",
        ...overrides,
    };
    fx.invitations.push(row);
    return { row, token };
}

function digestOf(email: string): string {
    const { lookupDigestV1, normalizeIdentifier } = jest.requireActual("../account-identifier-value") as typeof import("../account-identifier-value");
    return lookupDigestV1(Buffer.alloc(32, 7), "email", normalizeIdentifier("email", email));
}
function cipherOf(email: string): string {
    const { encryptIdentifierValue, normalizeIdentifier } = jest.requireActual("../account-identifier-value") as typeof import("../account-identifier-value");
    return encryptIdentifierValue(Buffer.alloc(32, 7), normalizeIdentifier("email", email));
}

describe("AdminInvitationService · 控制面", () => {
    it("creates an invitation, sends the email, audits, and never returns the token", async () => {
        const fx = setup();
        seedConnection(fx);
        const view = await fx.service.create({ email: "Bob@Corp.test ", newAccount: { account: "bob-admin" }, connectionKey: "feishu-admin" }, "u1");
        expect(view.invitationId).toBe("1");
        expect(view.email).toBe("bob@corp.test");
        expect(view.status).toBe(AdminInvitationStatus.PENDING);
        expect(JSON.stringify(view)).not.toMatch(/[A-Za-z0-9_-]{43}/); // 不含 token 明文
        expect(fx.sentInvitations).toHaveLength(1);
        expect(fx.sentInvitations[0].to).toBe("bob@corp.test");
        expect(fx.sentInvitations[0].acceptUrl).toMatch(/^http:\/\/localhost:8090\/invite\/[A-Za-z0-9_-]{43}$/);
        expect(fx.logs[0]).toMatchObject({ action: "admin_invitation_created", userId: "u1" });
        expect(fx.invitations[0].tokenHash).toBe(hashInvitationToken(fx.sentInvitations[0].acceptUrl.split("/invite/")[1]));
    });

    it("rejects invalid shapes: bad email, both/neither target, account conflict, unpublished connection, duplicate pending", async () => {
        const fx = setup();
        seedConnection(fx);
        await expect(fx.service.create({ email: "not-an-email", newAccount: { account: "bob-admin" } }, "u1")).rejects.toThrow("邮箱格式");
        await expect(fx.service.create({ email: "bob@corp.test" }, "u1")).rejects.toThrow("仅指定一种目标形态");
        fx.users.push({ id: "u7", account: "taken-name", status: 1, isDeleted: 1 });
        await expect(fx.service.create({ email: "bob@corp.test", targetUserId: "u7", newAccount: { account: "bob-admin" } }, "u1")).rejects.toThrow("仅指定一种目标形态");
        await expect(fx.service.create({ email: "bob@corp.test", newAccount: { account: "taken-name" } }, "u1")).rejects.toThrow("占用");
        await expect(fx.service.create({ email: "bob@corp.test", newAccount: { account: "ab" } }, "u1")).rejects.toThrow("5-20");
        await expect(fx.service.create({ email: "bob@corp.test", newAccount: { account: "bob-admin" }, connectionKey: "missing" }, "u1")).rejects.toThrow("不存在");
        fx.adminIdentityLinks.isPublishedToPrebindLane.mockResolvedValueOnce(false);
        await expect(fx.service.create({ email: "bob@corp.test", newAccount: { account: "bob-admin" }, connectionKey: "feishu-admin" }, "u1")).rejects.toThrow("管理完成泳道");
        await fx.service.create({ email: "bob@corp.test", newAccount: { account: "bob-admin" } }, "u1");
        await expect(fx.service.create({ email: "bob@corp.test", newAccount: { account: "bob2-admin" } }, "u1")).rejects.toThrow("待接受的邀请");
    });

    it("fails fast when the email channel is unconfigured; delivery failure marks delivery_failed and allows resend with token rotation", async () => {
        const fx = setup({ senderReady: false });
        await expect(fx.service.create({ email: "bob@corp.test", newAccount: { account: "bob-admin" } }, "u1")).rejects.toThrow("邮件发送通道未配置");
        expect(fx.invitations).toHaveLength(0);

        const fx2 = setup();
        fx2.invitationSender.sendInvitation.mockRejectedValueOnce(new Error("smtp down"));
        await expect(fx2.service.create({ email: "bob@corp.test", newAccount: { account: "bob-admin" } }, "u1")).rejects.toThrow("投递失败");
        expect(fx2.invitations[0].status).toBe(AdminInvitationStatus.DELIVERY_FAILED);
        const oldHash = fx2.invitations[0].tokenHash;
        await fx2.service.resend(fx2.invitations[0].invitationId, "u1");
        expect(fx2.invitations[0].status).toBe(AdminInvitationStatus.PENDING);
        expect(fx2.invitations[0].tokenHash).not.toBe(oldHash); // 轮换
        expect(fx2.logs.some((entry) => entry.action === "admin_invitation_resent")).toBe(true);
    });

    it("lists with decrypted email and lazy-expired status; revoke only from pending/delivery_failed", async () => {
        const fx = setup();
        pendingInvitation(fx, { expiresAt: new Date(Date.now() - 1000) });
        const { row } = pendingInvitation(fx, { emailDigest: digestOf("carol@corp.test"), emailCiphertext: cipherOf("carol@corp.test") });
        const views = await fx.service.list();
        expect(views).toHaveLength(2);
        expect(views.find((v) => v.email === "carol@corp.test")?.status).toBe(AdminInvitationStatus.PENDING);
        expect(views.find((v) => v.email === "bob@corp.test")?.status).toBe(AdminInvitationStatus.EXPIRED);

        await fx.service.revoke(row.invitationId, "u1");
        expect(row.status).toBe(AdminInvitationStatus.REVOKED);
        await expect(fx.service.revoke(row.invitationId, "u1")).rejects.toThrow("可撤销");
    });
});

describe("AdminInvitationService · 受邀人公开闭环", () => {
    it("returns the same 404 wording for missing/revoked/accepted/expired tokens (anti-enumeration)", async () => {
        const fx = setup();
        const { token, row } = pendingInvitation(fx);
        const cases: string[] = [generateInvitationToken().token];
        row.status = AdminInvitationStatus.REVOKED; cases.push(token);
        const errors: string[] = [];
        for (const value of cases) {
            await fx.service.getPublicShape(value).catch((error) => errors.push(error.message));
        }
        expect(errors).toHaveLength(2);
        expect(new Set(errors).size).toBe(1);
        expect(errors[0]).toContain("邀请链接无效或已失效");
        row.status = AdminInvitationStatus.ACCEPTED;
        await expect(fx.service.getPublicShape(token)).rejects.toThrow("邀请链接无效或已失效");
        row.status = AdminInvitationStatus.PENDING;
        row.expiresAt = new Date(Date.now() - 1000);
        await expect(fx.service.getPublicShape(token)).rejects.toThrow("邀请链接无效或已失效");
    });

    it("verifies the invited email with an 8-digit code (max 5 attempts) then exposes the sso path", async () => {
        const fx = setup();
        seedConnection(fx);
        const { token, row } = pendingInvitation(fx);
        await fx.service.beginVerify(token);
        expect(fx.sentCodes[0].to).toBe("bob@corp.test");
        const code = fx.sentCodes[0].code;

        // 前 5 次错误均拒绝;第 6 次(超限)即使验证码正确也作废重来。
        for (let i = 0; i < 5; i += 1) await expect(fx.service.confirmVerify(token, "00000000")).rejects.toThrow("invalid or expired");
        await expect(fx.service.confirmVerify(token, code)).rejects.toThrow("invalid or expired");
        expect(fx.challenges.size).toBe(0);

        await fx.service.beginVerify(token);
        const code2 = fx.sentCodes[1].code;
        await expect(fx.service.confirmVerify(token, code2)).resolves.toEqual({ verified: true });
        expect(row.emailVerifiedAt).toBeInstanceOf(Date);
        const shape = await fx.service.getPublicShape(token);
        expect(shape).toMatchObject({ activationPath: "sso", connectionDisplayName: "飞书", emailVerified: true });
        expect(shape.maskedEmail).toBe("b***@corp.test");
    });

    it("degrades to the local path when the designated connection becomes unavailable", async () => {
        const fx = setup();
        seedConnection(fx);
        const { token, row } = pendingInvitation(fx);
        fx.adminIdentityLinks.isPublishedToPrebindLane.mockResolvedValue(false);
        const shape = await fx.service.getPublicShape(token);
        expect(shape.activationPath).toBe("local");
        expect(shape.connectionDisplayName).toBeNull();
        const views = await fx.service.list();
        expect(views[0].connectionUnavailable).toBe(true);
    });

    it("activates a new admin account with a local password after email verification", async () => {
        const fx = setup();
        const { token, row } = pendingInvitation(fx);
        await expect(fx.service.activateLocal(token, "secret-6+chars")).rejects.toThrow("请先完成受邀邮箱验证");
        await fx.service.beginVerify(token);
        await fx.service.confirmVerify(token, fx.sentCodes[0].code);
        const result = await fx.service.activateLocal(token, "secret-6+chars");
        expect(result).toEqual({ account: "bob-admin" });
        const user = fx.users.find((item) => item.account === "bob-admin");
        expect(user).toBeTruthy();
        expect(user.email).toBe("bob@corp.test");
        expect(user.password).not.toContain("secret-6+chars");
        expect(row.status).toBe(AdminInvitationStatus.ACCEPTED);
        expect(row.acceptedAt).toBeInstanceOf(Date);
        await expect(fx.service.activateLocal(token, "secret-6+chars")).rejects.toThrow("邀请链接无效或已失效");
    });

    it("resets an existing admin's password and bumps credentialVersion on local activation", async () => {
        const fx = setup();
        fx.users.push({ id: "u7", account: "existing", status: 1, isDeleted: 1, credentialVersion: 2, password: "old", salt: "old" });
        const { token, row } = pendingInvitation(fx, { targetUserId: "u7", newAccountProfile: null });
        await fx.service.beginVerify(token);
        await fx.service.confirmVerify(token, fx.sentCodes[0].code);
        const result = await fx.service.activateLocal(token, "new-secret-6+");
        expect(result).toEqual({ account: "existing" });
        expect(fx.users[0].credentialVersion).toBe(3); // 旧会话全部失效
        expect(fx.users[0].password).not.toBe("old");
    });
});

describe("AdminInvitationService · SSO 回调认领", () => {
    const identity = { connectionId: "c1", connectionKey: "feishu-admin", issuer: "https://feishu.example", subject: "ou_bob" };

    it("pins (connection, issuer, sub) onto a LINKED row and accepts the invitation (strict email match)", async () => {
        const fx = setup();
        seedConnection(fx);
        const { row } = pendingInvitation(fx, { emailVerifiedAt: new Date() });
        const result = await fx.service.claimByEmailProof({ ...identity, verifiedEmail: "BOB@corp.test" });
        expect(result).not.toBeNull();
        expect(fx.links).toHaveLength(1);
        expect(fx.links[0]).toMatchObject({ userId: expect.any(String), connectionId: "c1", issuer: identity.issuer, subject: "ou_bob", status: "linked" });
        expect(fx.users[0]).toMatchObject({ account: "bob-admin", email: "bob@corp.test" });
        expect(row.status).toBe(AdminInvitationStatus.ACCEPTED);
        expect(fx.logs.some((entry) => entry.action === "admin_invitation_accepted_sso")).toBe(true);
    });

    it("rejects when the IdP email differs, auditing only digests (no plaintext)", async () => {
        const fx = setup();
        seedConnection(fx);
        pendingInvitation(fx, { emailVerifiedAt: new Date() });
        const result = await fx.service.claimByEmailProof({ ...identity, verifiedEmail: "robert@corp.test" });
        expect(result).toBeNull();
        expect(fx.links).toHaveLength(0);
        const audit = fx.logs.find((entry) => entry.action === "admin_invitation_claim_mismatch");
        expect(audit).toBeTruthy();
        expect(JSON.stringify(audit)).not.toContain("robert@corp.test");
        expect(JSON.stringify(audit)).not.toContain("bob@corp.test");
    });

    it("rejects when email was not code-verified, invitation expired, or connection mismatched", async () => {
        const fx = setup();
        seedConnection(fx);
        pendingInvitation(fx); // 未过邮箱验证
        expect(await fx.service.claimByEmailProof({ ...identity, verifiedEmail: "bob@corp.test" })).toBeNull();

        const fx2 = setup();
        seedConnection(fx2);
        pendingInvitation(fx2, { emailVerifiedAt: new Date(), expiresAt: new Date(Date.now() - 1000) });
        expect(await fx2.service.claimByEmailProof({ ...identity, verifiedEmail: "bob@corp.test" })).toBeNull();

        const fx3 = setup();
        seedConnection(fx3);
        pendingInvitation(fx3, { emailVerifiedAt: new Date(), connectionId: "c-other" });
        expect(await fx3.service.claimByEmailProof({ ...identity, verifiedEmail: "bob@corp.test" })).toBeNull();
    });

    it("rejects when the lane publication was withdrawn between invitation and claim", async () => {
        const fx = setup();
        seedConnection(fx);
        pendingInvitation(fx, { emailVerifiedAt: new Date() });
        fx.adminIdentityLinks.isPublishedToPrebindLane.mockResolvedValue(false);
        expect(await fx.service.claimByEmailProof({ ...identity, verifiedEmail: "bob@corp.test" })).toBeNull();
        expect(fx.links).toHaveLength(0);
    });

    it("activates an existing admin account via SSO claim without touching its password", async () => {
        const fx = setup();
        seedConnection(fx);
        fx.users.push({ id: "u7", account: "existing", status: 1, isDeleted: 1, credentialVersion: 5 });
        const { row } = pendingInvitation(fx, { emailVerifiedAt: new Date(), targetUserId: "u7", newAccountProfile: null });
        const result = await fx.service.claimByEmailProof({ ...identity, verifiedEmail: "bob@corp.test" });
        expect(result?.user.id).toBe("u7");
        expect(fx.users[0].credentialVersion).toBe(5); // SSO 钉死不动密码纪元
        expect(fx.links[0].userId).toBe("u7");
        expect(row.status).toBe(AdminInvitationStatus.ACCEPTED);
    });
});
