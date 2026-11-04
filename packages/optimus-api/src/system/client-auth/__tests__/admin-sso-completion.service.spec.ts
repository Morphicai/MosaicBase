import { randomBytes } from "crypto";
import { AdminSsoCompletionService } from "../admin-sso-completion.service";
import { AdminAuthIdentityStatus } from "../entities/admin-auth-identity.entity";

function ticketShape(value: string) { return value; }

describe("AdminSsoCompletionService", () => {
    function setup() {
        const links: any[] = [];
        const users: any[] = [];
        const tickets = new Map<string, any>();
        const adminIdentities: any = {
            findOne: jest.fn(async ({ where }: any) => links.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null),
            update: jest.fn(async (criteria: any, patch: any) => {
                const row = links.find((item) => Object.entries(criteria).every(([key, value]) => item[key] === value));
                if (row) Object.assign(row, patch);
            }),
            create: jest.fn((raw: any) => ({ adminIdentityId: String(links.length + 1), verifiedAt: null, lastAuthenticatedAt: null, ...raw })),
            save: jest.fn(async (row: any) => { if (!links.includes(row)) links.push(row); return row; }),
        };
        const usersRepo: any = {
            findOne: jest.fn(async ({ where }: any) => users.find((row) => Object.entries(where).every(([key, value]) => String(row[key]) === String(value))) || null),
        };
        const state: any = {
            putCompletion: jest.fn(async (digest: string, payload: any) => { tickets.set(digest, payload); return true; }),
            consumeCompletion: jest.fn(async (digest: string) => { const value = tickets.get(digest); tickets.delete(digest); return value || null; }),
        };
        const adminSessions: any = { create: jest.fn(async () => ({ accessToken: "Bearer admin", session: { purpose: "normal", expiresAt: Date.now() + 3600_000 } })) };
        const operationLogs: any = { createLog: jest.fn(async () => null) };
        const domains: any[] = [];
        const identityDomains: any = {
            findOne: jest.fn(async ({ where }: any) => domains.find((row) => String(row.identityDomainId) === String(where.identityDomainId)) || null),
        };
        // 认领 mock 默认不命中;命中用例里它把新建 LINKED 行推进 links,模拟事务落库。
        const adminInvitations: any = { claimByEmailProof: jest.fn(async () => null) };
        const service = new AdminSsoCompletionService(adminIdentities, usersRepo, identityDomains, state, adminSessions, adminInvitations, operationLogs);
        const connection: any = { connectionId: "c9", connectionKey: "feishu-admin", applicationKey: "admin-app", driverKey: "feishu-web", enabled: true };
        const realm: any = { realmId: "r9", realmKey: "console", applicationKey: "admin-app", identityDomainId: "d9", publicConfig: { completionRedirectUri: "http://localhost:8090/login/sso" }, enabled: true };
        const identity: any = { issuer: "https://feishu.example", subject: "ou_admin_1", authenticatedAt: new Date(), evidence: { protocol: "fixture" } };
        return { service, links, users, state, adminSessions, operationLogs, connection, realm, identity, adminIdentities, identityDomains, domains, adminInvitations };
    }

    it("establishes an admin session for a linked identity and hands off a one-time ticket", async () => {
        const { service, links, users, adminSessions, realm, connection, identity, operationLogs } = setup();
        links.push({ adminIdentityId: "1", connectionId: "c9", issuer: "https://feishu.example", subject: "ou_admin_1", status: AdminAuthIdentityStatus.LINKED, userId: "u7", lastAuthenticatedAt: null });
        users.push({ id: "u7", status: 1, isDeleted: 1, credentialVersion: 3 });
        const handoff = await service.establishSession(connection, realm, identity, "10.0.0.8");
        expect(adminSessions.create).toHaveBeenCalledWith("u7", 3, "normal", undefined, { authMethod: "sso", connectionId: "c9", realmId: "r9", adminIdentityId: "1" });
        expect(handoff.redirectUri).toMatch(/^http:\/\/localhost:8090\/login\/sso\?admin_sso_ticket=[A-Za-z0-9_-]{43}$/);
        expect(links[0].lastAuthenticatedAt).toBeInstanceOf(Date);
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_sso_login", userId: "u7" }));
    });

    it("confirms a pre-bound (pending) identity on first SSO hit and then establishes the session", async () => {
        const { service, links, users, adminSessions, realm, connection, identity, operationLogs, adminIdentities } = setup();
        links.push({ adminIdentityId: "2", connectionId: "c9", issuer: "https://feishu.example", subject: "ou_admin_1", status: AdminAuthIdentityStatus.PENDING, userId: "u7", verifiedAt: null, lastAuthenticatedAt: null });
        users.push({ id: "u7", status: 1, isDeleted: 1, credentialVersion: 3 });
        const handoff = await service.establishSession(connection, realm, identity);
        expect(adminSessions.create).toHaveBeenCalledWith("u7", 3, "normal", undefined, { authMethod: "sso", connectionId: "c9", realmId: "r9", adminIdentityId: "2" });
        expect(handoff.redirectUri).toContain("admin_sso_ticket=");
        expect(adminIdentities.update).toHaveBeenCalledWith({ adminIdentityId: "2" }, expect.objectContaining({ status: AdminAuthIdentityStatus.LINKED, verifiedAt: expect.any(Date) }));
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_sso_link_verified", userId: "u7" }));
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_sso_login", userId: "u7" }));
    });

    it("rejects unlinked, revoked, disabled or deleted identities without a session", async () => {
        const { service, links, users, adminSessions, connection, realm, identity, operationLogs } = setup();
        await expect(service.establishSession(connection, realm, identity)).rejects.toThrow("未绑定管理员账号");
        expect(adminSessions.create).not.toHaveBeenCalled();
        links.push({ adminIdentityId: "1", connectionId: "c9", issuer: "https://feishu.example", subject: "ou_admin_1", status: AdminAuthIdentityStatus.REVOKED, userId: "u7" });
        users.push({ id: "u7", status: 1, isDeleted: 1, credentialVersion: 3 });
        await expect(service.establishSession(connection, realm, identity)).rejects.toThrow("未绑定管理员账号");
        links[0].status = AdminAuthIdentityStatus.LINKED;
        users[0].status = 0;
        await expect(service.establishSession(connection, realm, identity)).rejects.toThrow("管理员账号不可用");
        users[0].status = 1;
        users[0].isDeleted = 0;
        await expect(service.establishSession(connection, realm, identity)).rejects.toThrow("管理员账号不可用");
        users[0].isDeleted = 1;
        // 修复用户状态但换一个未登记的 subject:依旧拒绝。
        await expect(service.establishSession(connection, realm, { ...identity, subject: "ou_stranger" })).rejects.toThrow("未绑定管理员账号");
        expect(adminSessions.create).not.toHaveBeenCalled();
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_sso_denied" }));
    });

    it("claims a pending invitation by trusted IdP email proof and pins the sub (invitation onboarding)", async () => {
        const { service, links, users, adminSessions, realm, connection, identity, operationLogs, domains, adminInvitations, adminIdentities } = setup();
        domains.push({ identityDomainId: "d9", linkPolicy: { version: 1, trustedEmailSources: ["oidc"], autoLinkEmailSources: [], trustedPhoneSources: [], unverifiedEmailAction: "pending" } });
        const invited = { ...identity, verifiedEmail: { value: "Bob@Corp.test ", source: "oidc", upstreamIssuer: identity.issuer, upstreamSubject: identity.subject, observedAt: new Date(), method: "id_token", evidenceRef: "ev1" } };
        adminInvitations.claimByEmailProof.mockImplementation(async (params: any) => {
            // 规范化在邀请服务内完成;这里断言调用方传入的是原始证明值。
            expect(params.verifiedEmail).toBe("Bob@Corp.test ");
            const row = { adminIdentityId: "inv-1", connectionId: "c9", issuer: identity.issuer, subject: identity.subject, status: AdminAuthIdentityStatus.LINKED, userId: "u9", verifiedAt: new Date(), lastAuthenticatedAt: null };
            links.push(row);
            return { user: { id: "u9" }, invitation: { invitationId: "5" } };
        });
        users.push({ id: "u9", status: 1, isDeleted: 1, credentialVersion: 0 });
        const handoff = await service.establishSession(connection, realm, invited, "10.0.0.7");
        expect(adminInvitations.claimByEmailProof).toHaveBeenCalledWith(expect.objectContaining({ connectionId: "c9", connectionKey: "feishu-admin", issuer: identity.issuer, subject: identity.subject }));
        expect(adminSessions.create).toHaveBeenCalledWith("u9", 0, "normal", undefined, { authMethod: "sso", connectionId: "c9", realmId: "r9", adminIdentityId: "inv-1" });
        expect(handoff.redirectUri).toContain("admin_sso_ticket=");
        expect(adminIdentities.update).toHaveBeenCalledWith({ adminIdentityId: "inv-1" }, expect.objectContaining({ status: AdminAuthIdentityStatus.LINKED }));
        // 认领成功不再走「未绑定拒绝」审计
        expect(operationLogs.createLog).not.toHaveBeenCalledWith(expect.objectContaining({ action: "admin_sso_denied" }));
    });

    it("rejects invitation claim when the email proof source is not trusted by the identity domain", async () => {
        const { service, adminSessions, realm, connection, identity, operationLogs, domains, adminInvitations } = setup();
        domains.push({ identityDomainId: "d9", linkPolicy: { version: 1, trustedEmailSources: ["oidc"], autoLinkEmailSources: [], trustedPhoneSources: [], unverifiedEmailAction: "pending" } });
        const untrusted = { ...identity, verifiedEmail: { value: "bob@corp.test", source: "social-profile", upstreamIssuer: identity.issuer, upstreamSubject: identity.subject, observedAt: new Date(), method: "profile", evidenceRef: "ev2" } };
        await expect(service.establishSession(connection, realm, untrusted)).rejects.toThrow("未绑定管理员账号");
        expect(adminInvitations.claimByEmailProof).not.toHaveBeenCalled();
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_invitation_claim_untrusted" }));
        expect(adminSessions.create).not.toHaveBeenCalled();
    });

    it("falls through to the deny path when no pending invitation matches the IdP email", async () => {
        const { service, adminSessions, realm, connection, identity, domains, adminInvitations } = setup();
        domains.push({ identityDomainId: "d9", linkPolicy: { version: 1, trustedEmailSources: ["oidc"], autoLinkEmailSources: [], trustedPhoneSources: [], unverifiedEmailAction: "pending" } });
        const invited = { ...identity, verifiedEmail: { value: "stranger@corp.test", source: "oidc", upstreamIssuer: identity.issuer, upstreamSubject: identity.subject, observedAt: new Date(), method: "id_token", evidenceRef: "ev3" } };
        await expect(service.establishSession(connection, realm, invited)).rejects.toThrow("未绑定管理员账号");
        expect(adminInvitations.claimByEmailProof).toHaveBeenCalled();
        expect(adminSessions.create).not.toHaveBeenCalled();
    });

    it("exchanges a ticket exactly once and rejects malformed or replayed tickets", async () => {
        const { service, links, users, realm, connection, identity } = setup();
        links.push({ adminIdentityId: "1", connectionId: "c9", issuer: "https://feishu.example", subject: "ou_admin_1", status: AdminAuthIdentityStatus.LINKED, userId: "u7" });
        users.push({ id: "u7", status: 1, isDeleted: 1, credentialVersion: 3 });
        const handoff = await service.establishSession(connection, realm, identity);
        const ticket = ticketShape(new URL(handoff.redirectUri).searchParams.get("admin_sso_ticket")!);
        await expect(service.exchangeTicket("short")).rejects.toThrow("invalid or expired");
        const exchanged = await service.exchangeTicket(ticket);
        expect(exchanged).toMatchObject({ accessToken: "Bearer admin", session: { purpose: "normal" } });
        await expect(service.exchangeTicket(ticket)).rejects.toThrow("invalid or expired");
        await expect(service.exchangeTicket(randomBytes(32).toString("base64url"))).rejects.toThrow("invalid or expired");
    });

    it("validates completionRedirectUri before issuing a session, ticket or success audit (no orphan credentials)", async () => {
        const { service, links, users, adminSessions, state, connection, realm, identity, operationLogs } = setup();
        links.push({ adminIdentityId: "7", connectionId: "c9", issuer: "https://feishu.example", subject: "ou_admin_1", status: AdminAuthIdentityStatus.LINKED, userId: "u7", lastAuthenticatedAt: null });
        users.push({ id: "u7", status: 1, isDeleted: 1, credentialVersion: 3 });
        realm.publicConfig = {}; // completionRedirectUri 缺失
        await expect(service.establishSession(connection, realm, identity)).rejects.toThrow("completionRedirectUri");
        // 失败路径不留任何存活凭据与假成功审计(review 修复)
        expect(adminSessions.create).not.toHaveBeenCalled();
        expect(state.putCompletion).not.toHaveBeenCalled();
        expect(operationLogs.createLog).not.toHaveBeenCalledWith(expect.objectContaining({ action: "admin_sso_login" }));
    });

    it("keeps first-login binding unreachable when the realm does not enable it (default)", async () => {
        const { service, state, adminSessions, connection, realm, identity, operationLogs } = setup();
        await expect(service.establishSession(connection, realm, identity)).rejects.toThrow("未绑定管理员账号");
        expect(state.putCompletion).not.toHaveBeenCalled();
        expect(adminSessions.create).not.toHaveBeenCalled();
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_sso_denied" }));
    });

    it("enters a pending link instead of a session when the realm enables first-login binding", async () => {
        const { service, links, state, adminSessions, connection, realm, identity, operationLogs } = setup();
        realm.publicConfig.firstLoginLink = { enabled: true };
        const handoff = await service.establishSession(connection, realm, identity, "10.0.0.9");
        expect(handoff.redirectUri).toMatch(/^http:\/\/localhost:8090\/login\/sso\?admin_sso_link=[A-Za-z0-9_-]{43}$/);
        expect(adminSessions.create).not.toHaveBeenCalled();
        expect(state.putCompletion).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "admin-sso-link", connectionId: "c9", issuer: "https://feishu.example", subject: "ou_admin_1" }), 600);
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_sso_link_pending" }));

        // 已解除链接的身份不能经首登绑定复活:即使开关打开也维持拒绝。
        links.push({ adminIdentityId: "9", connectionId: "c9", issuer: "https://feishu.example", subject: "ou_admin_1", status: AdminAuthIdentityStatus.REVOKED, userId: "u7" });
        await expect(service.establishSession(connection, realm, identity)).rejects.toThrow("未绑定管理员账号");
        expect(adminSessions.create).not.toHaveBeenCalled();
    });

    it("completes first-login binding once with a password-authenticated admin and audits it", async () => {
        const { service, links, users, state, connection, realm, identity, operationLogs } = setup();
        realm.publicConfig.firstLoginLink = { enabled: true };
        users.push({ id: "u8", status: 1, isDeleted: 1, credentialVersion: 1 });
        const handoff = await service.establishSession(connection, realm, identity);
        const linkToken = new URL(handoff.redirectUri).searchParams.get("admin_sso_link")!;

        // 会话票据与绑定令牌不可互换:kind 隔离。
        links.push({ adminIdentityId: "1", connectionId: "c-other", issuer: "https://feishu.example", subject: "ou_other", status: AdminAuthIdentityStatus.LINKED, userId: "u7", lastAuthenticatedAt: null });
        users.push({ id: "u7", status: 1, isDeleted: 1, credentialVersion: 3 });
        const sessionHandoff = await service.establishSession(connection, realm, { ...identity, subject: "ou_other" });
        const ticket = new URL(sessionHandoff.redirectUri).searchParams.get("admin_sso_ticket")!;
        await expect(service.completeLink(ticket, "u8", undefined, { authMethod: "password" })).rejects.toThrow("invalid or expired");
        const strangerHandoff = await service.establishSession(connection, realm, { ...identity, subject: "ou_stranger2" });
        const strangerToken = new URL(strangerHandoff.redirectUri).searchParams.get("admin_sso_link")!;
        await expect(service.exchangeTicket(strangerToken)).rejects.toThrow("invalid or expired");

        const result = await service.completeLink(linkToken, "u8", "10.0.0.9", { authMethod: "password" });
        expect(result).toEqual({ linked: true });
        expect(links.at(-1)).toMatchObject({ userId: "u8", connectionId: "c9", issuer: "https://feishu.example", subject: "ou_admin_1", status: AdminAuthIdentityStatus.LINKED, verifiedAt: expect.any(Date), createdBy: "u8" });
        expect(operationLogs.createLog).toHaveBeenCalledWith(expect.objectContaining({ action: "admin_sso_first_login_linked", userId: "u8" }));
        await expect(service.completeLink(linkToken, "u8", undefined, { authMethod: "password" })).rejects.toThrow("invalid or expired");
        await expect(service.completeLink("short", "u8", undefined, { authMethod: "password" })).rejects.toThrow("invalid or expired");
        await expect(service.completeLink(randomBytes(32).toString("base64url"), "u8", undefined, { authMethod: "password" })).rejects.toThrow("invalid or expired");
        await expect(service.completeLink(randomBytes(32).toString("base64url"), "u404", undefined, { authMethod: "password" })).rejects.toThrow("invalid or expired");
        // 账号所有权由密码证明(红线):SSO 会话与不可读会话一律拒绝,绑定不落库
        const before = links.length;
        await expect(service.completeLink(linkToken, "u8", undefined, { authMethod: "sso" })).rejects.toThrow("密码登录");
        await expect(service.completeLink(linkToken, "u8", undefined, null)).rejects.toThrow("密码登录");
        expect(links.length).toBe(before);
    });
});
