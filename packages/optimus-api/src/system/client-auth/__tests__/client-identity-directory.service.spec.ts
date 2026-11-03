import { ClientIdentityDirectoryService, VerifiedClientIdentity } from "../client-identity-directory.service";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthCanonicalIdentityEntity } from "../entities/auth-canonical-identity.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthAccountIdentifierEntity } from "../entities/auth-account-identifier.entity";
import { AuthLocalCredentialEntity } from "../entities/auth-local-credential.entity";
import { AuthIdentifierAuditEntity } from "../entities/auth-identifier-audit.entity";
import { AuthProviderIntegrationEntity } from "../onboarding/auth-provider-integration.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";
import { encryptIdentifierValue } from "../account-identifier-value";

describe("ClientIdentityDirectoryService", () => {
    function setup() {
        const users: any[] = [];
        const identities: any[] = [];
        const canonicalIdentities: any[] = [];
        const accountIdentifiers: any[] = [];
        const domains = [{ identityDomainId: "1", enabled: true, linkPolicy: { version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: [], unverifiedEmailAction: "independent" } }];
        const connections = [{ connectionId: "1", enabled: true, driverKey: "generic-oidc", methodKind: "google" }, { connectionId: "2", enabled: true, driverKey: "generic-oidc", methodKind: "google" }];
        const integrations: any[] = [];
        // D9 发布关系:默认把两条连接发布到一个启用的 client-app 入口
        const realms: any[] = [{ realmId: "r1", realmKey: "app", enabled: true, applicationKey: "client-app" }, { realmId: "r2", realmKey: "console", enabled: true, applicationKey: "admin-app" }];
        const bindings: any[] = [{ realmId: "r1", connectionId: "1", enabled: true }, { realmId: "r1", connectionId: "2", enabled: true }];
        const repository = (entity: any): any => {
            if (entity === AuthAccountIdentifierEntity) return {
                find: async ({ where }: any) => accountIdentifiers.filter((item) => Object.entries(where).every(([key, value]) => String(item[key]) === String(value))),
                findOne: async ({ where, relations }: any) => {
                    const row = accountIdentifiers.find((item) => Object.entries(where).every(([key, value]) => String(item[key]) === String(value)));
                    return row && relations ? { ...row, user: users.find((user) => String(user.userId) === String(row.userId)) } : row || null;
                },
                create: (input: any) => ({ ...input }),
                save: async (row: any) => { accountIdentifiers.push({ ...row, accountIdentifierId: String(accountIdentifiers.length + 1) }); return row; },
            };
            if (entity === AuthLocalCredentialEntity) return { findOne: async () => null };
            if (entity === AuthIdentifierAuditEntity) return { create: (input: any) => ({ ...input }), save: async (row: any) => row };
            if (entity === AuthExternalIdentityEntity) return {
                findOne: async ({ where }: any) => {
                    const row = identities.find((item) => Object.entries(where).every(([key, value]) => item[key] === value));
                    return row ? { ...row, user: users.find((user) => user.userId === row.userId) } : null;
                },
                create: (input: any) => ({ ...input }),
                find: async ({ where }: any) => identities.filter((item) => Object.entries(where).every(([key, value]) => String(item[key]) === String(value))),
                save: async (row: any) => {
                    const index = identities.findIndex((item) => item.externalIdentityId === row.externalIdentityId || (
                        item.identityDomainId === row.identityDomainId && item.connectionId === row.connectionId && item.issuer === row.issuer && item.subject === row.subject
                    ));
                    const saved = { ...row, externalIdentityId: row.externalIdentityId || String(identities.length + 1) };
                    if (index >= 0) identities[index] = saved;
                    else identities.push(saved);
                    return saved;
                },
            };
            if (entity === AuthCanonicalIdentityEntity) return {
                findOne: async ({ where, relations }: any) => {
                    const row = canonicalIdentities.find((item) => Object.entries(where).every(([key, value]) => String(item[key]) === String(value)));
                    return row && relations ? { ...row, user: users.find((user) => String(user.userId) === String(row.userId)) } : row || null;
                },
                create: (input: any) => ({ ...input }),
                save: async (row: any) => {
                    const saved = { ...row, canonicalIdentityId: String(canonicalIdentities.length + 1) };
                    canonicalIdentities.push(saved);
                    return saved;
                },
            };
            if (entity === ClientUserEntity) return {
                findOne: async ({ where }: any) => users.find((user) => Object.entries(where).every(([key, value]) => user[key] === value)) || null,
                create: (input: any) => ({ ...input }),
                save: async (row: any) => {
                    const saved = { ...row, userId: row.userId || String(users.length + 1) };
                    users.push(saved);
                    return saved;
                },
            };
            if (entity === AuthIdentityDomainEntity) return { findOne: async ({ where }: any) => domains.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null };
            if (entity === AuthConnectionEntity) return {
                findOne: async ({ where }: any) => connections.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null,
                find: async () => connections,
            };
            if (entity === AuthProviderIntegrationEntity) return { find: async () => integrations };
            if (entity === AuthRealmConnectionEntity) return { find: async () => bindings };
            if (entity === AuthRealmEntity) return { find: async () => realms };
            throw new Error("unexpected repository");
        };
        const manager: any = { getRepository: repository, transaction: async (fn: any) => fn(manager) };
        const config: any = { get: (key: string) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? Buffer.alloc(32, 7).toString("base64") : undefined };
        const service = new ClientIdentityDirectoryService({ manager } as any, {} as any, {} as any, {} as any, config, { verify: async () => true } as any);
        return { service, users, identities, canonicalIdentities, accountIdentifiers, domains, connections, integrations, realms, bindings };
    }

    const identity = (subject: string, email = "same@example.com", connectionId = "1"): VerifiedClientIdentity => ({
        identityDomainId: "1",
        connectionId,
        issuer: "https://issuer.example",
        subject,
        authenticatedAt: new Date("2026-09-23T00:00:00.000Z"),
        registerSource: "external:test",
        profile: { email, nickname: "display" },
    });

    it("does not auto-merge two verified identities that share an email", async () => {
        const { service, users, identities } = setup();
        const first = await service.resolveOrCreate(identity("subject-a"));
        const second = await service.resolveOrCreate(identity("subject-b"));

        expect(first.userId).not.toBe(second.userId);
        expect(users).toHaveLength(2);
        expect(users.every((user) => user.email === null && user.phone === null)).toBe(true);
        expect(identities).toHaveLength(2);
        expect(identities.every((row) => row.profileSnapshot.email === "same@example.com")).toBe(true);
    });

    it("initializes only display fields for a first external identity", async () => {
        const { service } = setup();
        const user = await service.resolveOrCreate({
            ...identity("subject-profile"),
            profile: { email: "profile@example.com", emailVerified: true, displayName: "Provider Name", avatar: "https://avatar.example/u.png", username: "provider-handle" },
        });
        expect(user).toMatchObject({
            nickname: "Provider Name",
            avatar: "https://avatar.example/u.png",
            username: null,
            email: null,
            phone: null,
        });
    });

    it("does not allow a verified identity bound to one user to be linked to another", async () => {
        const { service } = setup();
        const first = await service.resolveOrCreate(identity("subject-a"));
        const second = await service.resolveOrCreate(identity("subject-b", "other@example.com"));

        await expect(service.linkVerifiedIdentity(second.userId, identity("subject-a"))).rejects.toThrow("already bound");
        await expect(service.linkVerifiedIdentity(first.userId, identity("subject-b", "other@example.com"))).rejects.toThrow("already bound");
    });

    it("keeps app-scoped openid identities separate across WeChat Connections", async () => {
        const { service, users } = setup();
        const first = await service.resolveOrCreate(identity("same-openid", "", "1"));
        const second = await service.resolveOrCreate(identity("same-openid", "", "2"));
        expect(first.userId).not.toBe(second.userId);
        expect(users).toHaveLength(2);
    });

    it("returns the same account for a returning external subject after its email changes", async () => {
        const { service, users } = setup();
        const first = await service.resolveOrCreate(identity("stable-subject", "old@example.com"));
        const second = await service.resolveOrCreate(identity("stable-subject", "new@example.com"));
        expect(second.userId).toBe(first.userId);
        expect(users).toHaveLength(1);
    });

    it("binds two reviewed paths with the same original Google subject to one user", async () => {
        const { service, users, identities, canonicalIdentities } = setup();
        const proof = { issuer: "https://accounts.google.com", subject: "google-sub-42", proof: "google-id-token" as const };
        const first = await service.resolveOrCreate({ ...identity("google-sub-42", "old@example.com", "1"), canonicalIdentity: proof });
        const second = await service.resolveOrCreate({ ...identity("different-upstream-sub", "new@example.com", "2"), canonicalIdentity: proof });
        expect(second.userId).toBe(first.userId);
        expect(users).toHaveLength(1);
        expect(identities).toHaveLength(2);
        expect(canonicalIdentities).toHaveLength(1);
    });

    it("rejects an attempt to attach another user's canonical Google subject", async () => {
        const { service } = setup();
        const proof = { issuer: "https://accounts.google.com", subject: "google-sub-42", proof: "google-id-token" as const };
        await service.resolveOrCreate({ ...identity("google-sub-42"), canonicalIdentity: proof });
        const other = await service.resolveOrCreate(identity("other-subject", "other@example.com", "2"));
        await expect(service.linkVerifiedIdentity(other.userId, { ...identity("new-subject", "other@example.com", "2"), canonicalIdentity: proof }))
            .rejects.toThrow("Canonical identity is bound to another client user");
    });

    describe("tenant enforced SSO (ssoRequired)", () => {
        const enforcedConnection = () => ({
            connectionId: "9", enabled: true, driverKey: "generic-oidc", applicationKey: "client-app",
            publicConfig: { loginDomains: ["corp.com"], ssoEnforced: true },
        });
        const verifiedEmail = (value: string, subject: string, connectionId: string): VerifiedClientIdentity => ({
            ...identity(subject, value, connectionId),
            autoLinkEligible: true,
            verifiedEmail: {
                value, source: "google-id-token", upstreamIssuer: "https://issuer.example", upstreamSubject: subject,
                observedAt: new Date("2026-09-23T00:00:00.000Z"), method: "oidc-email-verified", evidenceRef: "fixture",
            },
        });
        const allowAutoLink = (context: any) => {
            context.domains[0].linkPolicy = { version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: ["google-id-token"], unverifiedEmailAction: "independent" };
        };
        const seedEnforcedConnection = (context: any) => {
            (context.connections as any[]).push(enforcedConnection());
            // D9:enforced 判定只覆盖发布到启用中 client-app 入口的方式——补发布记录
            (context.bindings as any[]).push({ realmId: "r1", connectionId: "9", enabled: true });
        };
        const seedEnforcedAccount = (context: any) => {
            seedEnforcedConnection(context);
            allowAutoLink(context);
            const { users, identities, accountIdentifiers } = context;
            users.push({ userId: "u-local", status: "active", nickname: "Local Alice" });
            identities.push({ identityDomainId: "1", connectionId: "1", issuer: "https://issuer.example", subject: "local-alice", userId: "u-local", profileSnapshot: { authLinkingEligible: true } });
            accountIdentifiers.push({
                identityDomainId: "1", userId: "u-local", identifierKind: "email",
                lookupDigest: "digest-alice", proofSource: "google-id-token", proofMethod: "fixture",
                encryptedValue: encryptIdentifierValue(Buffer.alloc(32, 7), "alice@corp.com"),
            });
        };

        it("blocks a non-enforcing connection from signing in when the account email hits an enforced domain", async () => {
            const context = setup();
            seedEnforcedAccount(context);
            // 同一账号经本地凭据路径重登录(无邮箱候选):既有已验证邮箱命中 enforced 域名 → ssoRequired
            await expect(context.service.resolveOrCreate(identity("local-alice", "local@example.com", "1")))
                .rejects.toThrow("企业身份源登录");
            // 判定先于任何写:被拒身份不留新的认证时间戳
            expect(context.identities.find((row: any) => row.subject === "local-alice")?.lastAuthenticatedAt).toBeUndefined();
        });

        it("blocks a social identity with an enforced-domain email from auto-linking into the account", async () => {
            const context = setup();
            seedEnforcedAccount(context);
            // 新身份带已验证企业邮箱走非强制 Connection:即使自动关联策略允许,绑定前仍被拒
            const error = await context.service.resolveOrCreate(verifiedEmail("alice@corp.com", "social-alice", "1")).catch((value) => value);
            expect(error.message).toContain("企业身份源登录");
            expect(error.getResponse()).toMatchObject({ code: "ssoRequired", bizCode: 200007 });
        });

        it("blocks pending-link completion that would bind an enforced-domain email through another connection", async () => {
            const context = setup();
            seedEnforcedAccount(context);
            await expect(context.service.linkVerifiedIdentity("u-local", verifiedEmail("alice@corp.com", "link-alice", "1")))
                .rejects.toThrow("企业身份源登录");
        });

        it("allows the enforcing connection itself and frees accounts when enforcement is off", async () => {
            const context = setup();
            seedEnforcedConnection(context);
            allowAutoLink(context);
            await expect(context.service.resolveOrCreate(verifiedEmail("alice@corp.com", "idp-alice", "9")))
                .resolves.toMatchObject({ userId: expect.any(String) });
            expect(context.accountIdentifiers).toHaveLength(1);
            // 关闭 enforced 后,同一邮箱经其它 Connection 可正常自动关联
            (context.connections.find((row: any) => row.connectionId === "9") as any).publicConfig.ssoEnforced = false;
            await expect(context.service.resolveOrCreate(verifiedEmail("alice@corp.com", "social-alice", "1")))
                .resolves.toMatchObject({ userId: expect.any(String) });
        });

        it("ignores admin-published and disabled connections when building the enforced map", async () => {
            const context = setup();
            seedEnforcedAccount(context);
            (context.connections as any[]).push(
                { connectionId: "8", enabled: true, driverKey: "generic-oidc", publicConfig: { loginDomains: ["corp.com"], ssoEnforced: true } },
                { connectionId: "7", enabled: false, driverKey: "generic-oidc", publicConfig: { loginDomains: ["corp.com"], ssoEnforced: true } },
            );
            // id=8 只发布到管理端应用入口(D9),不进入 client-app enforced 判定
            (context.bindings as any[]).push({ realmId: "r2", connectionId: "8", enabled: true });
            // 仍由 id=9 的 client-app 启用方式承接判定;非强制连接登录被拦
            await expect(context.service.resolveOrCreate(identity("local-alice", "local@example.com", "1")))
                .rejects.toThrow("企业身份源登录");
        });
    });
});
