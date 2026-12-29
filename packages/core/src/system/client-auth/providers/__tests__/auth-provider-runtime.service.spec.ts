import { fixtureSources } from "./runtime-source.fixture";
import { AuthProviderRuntimeService } from "../auth-provider-runtime.service";
import { AuthProviderRegistry } from "../auth-provider-registry.service";
import { LocalPasswordDriver } from "../local-password.provider";
import { googlePublicConfig } from "../google-preset";
import { linkRequired } from "../../auth-link-error";

describe("AuthProviderRuntimeService", () => {
    /** 直接构造 runtime 的夹具共用:应用行查询(completionLane/applicationLane)要有 manager。 */
    const applicationRows = () => ({
        manager: { getRepository: jest.fn(() => ({ findOne: jest.fn(async ({ where }: any) => (where?.applicationKey
            ? { applicationKey: where.applicationKey, enabled: true, completionPolicyRef: where.applicationKey === "admin-app" ? "admin-prebind" : "client-jit" }
            : null)) })) },
    });

    function setup(untrustedCanonical = false, untrustedEmail = false, untrustedPhone = false, text?: any) {
        const state = new Map<string, any>();
        const pending = new Map<string, any>();
        const realm = { realmId: "r1", realmKey: "shop", identityDomainId: "d1", enabled: true } as any;
        const connection = { connectionId: "c1", connectionKey: "mock", driverKey: "generic-oidc", enabled: true, publicConfig: {} } as any;
        const binding = { realmId: "r1", connectionId: "c1", enabled: true, isDefault: true, displayOrder: 0 } as any;
        const realms: any = { findOne: jest.fn(async () => realm), find: jest.fn(async () => []) };
        const connections: any = { findOne: jest.fn(async ({ where }: any) => where.connectionKey ? connection : connection) };
        const bindings: any = { find: jest.fn(async () => [binding]), findOne: jest.fn(async () => binding.enabled ? binding : null) };
        const transactions: any = {
            create: jest.fn((input: any) => input),
            save: jest.fn(async (input: any) => input),
            findOne: jest.fn(async ({ where }: any) => ({ transactionId: where.transactionId, status: "pending" })),
            manager: {
                // D4:完成策略泳道按应用行的 completionPolicyRef 解析;夹具给出两行内置应用
                getRepository: jest.fn(() => ({
                    findOne: jest.fn(async ({ where }: any) => where?.applicationKey
                        ? { applicationKey: where.applicationKey, enabled: true, completionPolicyRef: where.applicationKey === "admin-app" ? "admin-prebind" : "client-jit" }
                        : null),
                })),
            },
        };
        const registry = new AuthProviderRegistry();
        registry.initialize([{
            driverKey: "generic-oidc",
            begin: async () => ({ mode: "form", transactionContext: { fixture: true } }),
            complete: async (_connection, transaction, input) => {
                if (input.replay) throw new Error("replay");
                return { connectionId: transaction.connectionId, issuer: "https://issuer.test", subject: "subject-1", authenticatedAt: new Date(), evidence: { protocol: "fixture" }, profile: { email: "external@example.com" }, ...(untrustedCanonical ? { canonicalIdentity: { issuer: "https://accounts.google.com", subject: "spoofed-sub", proof: "google-id-token" as const } } : {}), ...(untrustedEmail ? { verifiedEmail: { value: "external@example.com", source: "google-id-token", upstreamIssuer: "https://accounts.google.com", upstreamSubject: "subject-1", observedAt: new Date(), method: "oidc-email-verified", evidenceRef: "verified-google-id-token" } } : {}), ...(untrustedPhone ? { verifiedPhone: { value: "+14155550100", source: "fake-phone", upstreamIssuer: "https://issuer.test", upstreamSubject: "subject-1", observedAt: new Date(), method: "sms", evidenceRef: "untrusted" } } : {}) };
            },
        }]);
        const stateStore: any = {
            getTransaction: jest.fn(async (id: string) => state.get(id) || null), claimTransaction: jest.fn(async () => true), releaseTransaction: jest.fn(async () => undefined), putTransaction: jest.fn(async (id: string, payload: any) => { state.set(id, payload); return true; }),
            consumeTransaction: jest.fn(async (id: string) => state.has(id) ? state.delete(id) || null : null),
            putPendingLink: jest.fn(async (id: string, payload: any) => { pending.set(id, payload); return true; }),
            getPendingLink: jest.fn(async (id: string) => pending.get(id) || null),
            consumePendingLink: jest.fn(async (id: string) => { const value = pending.get(id); pending.delete(id); return value || null; }),
        };
        // Map.delete returns a boolean, so return the saved payload explicitly in the test double.
        stateStore.consumeTransaction = jest.fn(async (id: string) => { const value = state.get(id); state.delete(id); return value || null; });
        const credentials: any = { resolve: jest.fn(async () => ({})) };
        const directory: any = { resolveOrCreate: jest.fn(async () => ({ userId: "u1", status: "active" })), linkVerifiedIdentity: jest.fn(async () => ({ userId: "u1" })) };
        const sessions: any = { issueFor: jest.fn(async () => ({ accessToken: "platform", refreshToken: "refresh", expiresIn: 60, sessionId: "sid" })) };
        const adminCompletion: any = { establishSession: jest.fn(async () => ({ redirectUri: "https://admin.example/login/sso?admin_sso_ticket=ticket" })), exchangeTicket: jest.fn() };
        const service = new AuthProviderRuntimeService(connections, realms, bindings, transactions, registry, stateStore, credentials, directory, sessions, fixtureSources(credentials), adminCompletion, text);
        return { service, stateStore, directory, sessions, adminCompletion, connection, binding, bindings, realm, credentials };
    }

    it("keeps Provider output behind directory and platform session issuance", async () => {
        const { service, stateStore, directory, sessions } = setup();
        const started = await service.begin("shop");
        expect(started.mode).toBe("form");
        const completed = await service.complete(started.transactionId, {});
        expect(completed.tokens.accessToken).toBe("platform");
        expect(directory.resolveOrCreate).toHaveBeenCalledWith(expect.objectContaining({ issuer: "https://issuer.test", subject: "subject-1" }));
        expect(sessions.issueFor).toHaveBeenCalled();
        expect(stateStore.consumeTransaction).toHaveBeenCalledWith(started.transactionId);
        await expect(service.complete(started.transactionId, {})).rejects.toThrow("missing");
    });

    it("renders the published name for a new language while preserving an active login transaction", async () => {
        const resolve = jest.fn(async (_: unknown, locale: string) => [{ text: locale === "zh-CN" ? "登录" : "Sign in", locale }]);
        const { service, binding } = setup(false, false, false, { resolve });
        jest.spyOn((service as any).sources, "describePublicMethod").mockResolvedValue({
            name: "Default name", mode: "form", kind: "password", icon: "key", slug: "password",
        });
        binding.bindingConfig = { displayName: "Default name", displayNameReference: {
            kind: "text", parts: [{ kind: "message", namespace: "portal", key: "site.signIn",
                fallback: { text: "Sign in", locale: "en-US" } }],
        } };
        const started = await service.begin("shop");
        const english = await service.publicConfig("shop", "en-US");
        const chinese = await service.publicConfig("shop", "zh-CN");
        expect(english.methods[0]).toMatchObject({ connectionKey: "mock", name: "Sign in", nameLocale: "en-US" });
        expect(chinese.methods[0]).toMatchObject({ connectionKey: "mock", name: "登录", nameLocale: "zh-CN" });
        expect(await service.complete(started.transactionId, {})).toMatchObject({ tokens: { accessToken: "platform" } });
    });

    it("rejects configuration or Domain changes during an in-flight transaction", async () => {
        const { service, connection, sessions } = setup(); const started = await service.begin("shop");
        connection.publicConfig = { issuer: "https://changed.example" };
        await expect(service.complete(started.transactionId, {})).rejects.toThrow("configuration changed");
        expect(sessions.issueFor).not.toHaveBeenCalled();
    });

    it("keeps in-flight transactions alive across pure policy changes (D8 fingerprint whitelist)", async () => {
        // 协议配置变更作废在途事务(上一条);纯策略键(loginDomains/ssoEnforced)变更不误伤
        const { service, connection, sessions } = setup(); const started = await service.begin("shop");
        connection.publicConfig = { loginDomains: ["corp.example"], ssoEnforced: true };
        const completed = await service.complete(started.transactionId, {});
        expect(completed.tokens.accessToken).toBe("platform");
        expect(sessions.issueFor).toHaveBeenCalled();
    });

    it("keeps entry domains apart at begin: each surface only serves its own application", async () => {
        const { service, realm } = setup();
        realm.applicationKey = "admin-app";
        await expect(service.begin("shop")).rejects.toThrow("not found or disabled");
        await expect(service.begin("shop", undefined, "signIn", "admin-app")).resolves.toMatchObject({ mode: "form" });
        realm.applicationKey = "client-app";
        await expect(service.begin("shop", undefined, "signIn", "admin-app")).rejects.toThrow("not found or disabled");
        await expect(service.begin("shop")).resolves.toMatchObject({ mode: "form" });
    });

    it("locks the realm entry domain into the transaction and rejects drift at completion", async () => {
        const { service, stateStore, realm, sessions } = setup();
        const started = await service.begin("shop");
        expect(stateStore.putTransaction).toHaveBeenCalledWith(started.transactionId,
            expect.objectContaining({ context: expect.objectContaining({ applicationKey: "client-app" }) }), expect.any(Number));
        realm.applicationKey = "admin-app";
        await expect(service.complete(started.transactionId, {})).rejects.toThrow("configuration changed");
        expect(sessions.issueFor).not.toHaveBeenCalled();
    });

    it("rejects begin when the method is not published to the realm (no publish record)", async () => {
        // D9:方式的应用归属只经发布关系;无发布记录即不可见(fail-closed)
        const { service, bindings, sessions } = setup();
        bindings.findOne = jest.fn(async () => null);
        bindings.find = jest.fn(async () => []);
        await expect(service.begin("shop")).rejects.toThrow("no enabled standard connection");
        expect(sessions.issueFor).not.toHaveBeenCalled();
    });

    it("hides admin realms from the C-end public config", async () => {
        const { service, realm } = setup();
        realm.applicationKey = "admin-app";
        await expect(service.publicConfig("shop")).rejects.toThrow("not found or disabled");
    });

    it("dispatches an admin-app transaction to the admin completion lane and never issues a client session", async () => {
        const { service, realm, connection, adminCompletion, sessions } = setup();
        realm.applicationKey = "admin-app";
        const started = await service.begin("shop", undefined, "signIn", "admin-app");
        const completed = await service.complete(started.transactionId, {});
        expect(adminCompletion.establishSession).toHaveBeenCalledWith(
            connection, realm, expect.objectContaining({ issuer: "https://issuer.test", subject: "subject-1" }), undefined);
        expect(completed.adminSso).toEqual({ redirectUri: "https://admin.example/login/sso?admin_sso_ticket=ticket" });
        expect(completed.tokens).toBeNull();
        // 关卡④:C 端会话路径对 admin 域不可达。
        expect(sessions.issueFor).not.toHaveBeenCalled();
    });

    it("denies completion when the application row is missing, disabled or carries an unknown policy ref (review M2 fail-closed)", async () => {
        // 旧实现把未知归属回落 client-jit(最宽松泳道:自动开户+签发 C 端会话)——
        // 管理端/第三应用的完成会变成开号入口。现在一律拒绝,不落任何会话/开户。
        for (const row of [null, { applicationKey: "client-app", enabled: false, completionPolicyRef: "client-jit" }, { applicationKey: "client-app", enabled: true, completionPolicyRef: "mystery-lane" }]) {
            const { service, stateStore, sessions, adminCompletion } = setup();
            const started = await service.begin("shop");
            // mock 模拟真查询语义:where 带 enabled:true,停用行与缺行同样查不到
            (service as any).transactions.manager.getRepository = jest.fn(() => ({ findOne: jest.fn(async () => (row && row.enabled === true ? row : null)) }));
            expect(await (service as any).applicationLane("client-app")).toBeNull();
            await expect(service.complete(started.transactionId, {})).rejects.toThrow("completion policy is unavailable");
            expect(sessions.issueFor).not.toHaveBeenCalled();
            expect(adminCompletion.establishSession).not.toHaveBeenCalled();
            expect(stateStore.consumeTransaction).toHaveBeenCalledWith(started.transactionId);
        }
    });

    it("publishes only admin-realm redirect methods as minimal display descriptors", async () => {
        const { service, realm, connection } = setup(false, false, false, { resolve: async (_: unknown, locale: string) => [
            { text: locale === "zh-CN" ? "飞书登录" : "Feishu", ...(locale && { locale }) },
        ] });
        const label = { kind: "message", namespace: "portal", key: "auth.feishu", fallback: { text: "Feishu", locale: "en-US" } };
        const consoleRealm = { realmId: "r2", realmKey: "console", enabled: true, applicationKey: "admin-app" };
        const legacyRealm = { realmId: "r3", realmKey: "console-legacy", enabled: true, applicationKey: "admin-app" };
        jest.spyOn((service as any).realms, "find").mockResolvedValue([realm, consoleRealm, legacyRealm]);
        const redirectConnection = { ...connection, connectionId: "c2", connectionKey: "feishu-admin", applicationKey: "admin-app", methodKind: "corporate-sso" };
        const formConnection = { ...connection, connectionId: "c3", connectionKey: "legacy-form", applicationKey: "admin-app", methodKind: "custom-form" };
        jest.spyOn((service as any).connections, "findOne").mockImplementation(async ({ where }: any) =>
            where.connectionId === "c3" ? formConnection : redirectConnection);
        jest.spyOn((service as any).bindings, "find").mockImplementation(async ({ where }: any) =>
            where.realmId === "r3" ? [{ realmId: "r3", connectionId: "c3", enabled: true, displayOrder: 1 }]
                : where.realmId === "r2" ? [{ realmId: "r2", connectionId: "c2", enabled: true, displayOrder: 0, bindingConfig: { displayNameReference: label } }]
                : [{ realmId: "r1", connectionId: "c1", enabled: true, displayOrder: 0 }]);
        jest.spyOn((service as any).sources, "describePublicMethod").mockImplementation(async (row: any) =>
            row.connectionKey === "legacy-form"
                ? { kind: "custom-form", slug: "custom", name: "Legacy form", icon: "custom", mode: "form" }
                : { kind: "corporate-sso", slug: "corporate-sso", name: "Feishu", icon: "custom", logo: { url: "https://assets.example/feishu.svg" }, mode: "redirect" });
        const config = await service.adminPublicConfig();
        // 精确匹配:C 端 Realm 不进入,表单模式不进入,输出只含展示字段(无 issuer/clientId/publicConfig/secrets)。
        expect(config.methods).toEqual([{ realmKey: "console", connectionKey: "feishu-admin", name: "Feishu", icon: "custom", logo: { url: "https://assets.example/feishu.svg" }, displayOrder: 0 }]);
        const translated = await service.adminPublicConfig("admin-app", "zh-CN");
        expect(translated.methods).toEqual([{ ...config.methods[0], name: "飞书登录", nameLocale: "zh-CN" }]);
    });

    it("returns an empty admin public config when no admin realms exist", async () => {
        const { service } = setup();
        jest.spyOn((service as any).realms, "find").mockResolvedValue([]);
        await expect(service.adminPublicConfig()).resolves.toEqual({ methods: [] });
    });

    it("rejects an unclassified OIDC driver's attempted Google canonical identity", async () => {
        const { service, directory, sessions } = setup(true);
        const started = await service.begin("shop");
        await expect(service.complete(started.transactionId, {})).rejects.toThrow("Driver has no admitted identity evidence capability");
        expect(directory.resolveOrCreate).not.toHaveBeenCalled();
        expect(sessions.issueFor).not.toHaveBeenCalled();
    });

    it("rejects an unclassified OIDC driver's attempted verified email proof", async () => {
        const { service, directory, sessions } = setup(false, true);
        const started = await service.begin("shop");
        await expect(service.complete(started.transactionId, {})).rejects.toThrow("Driver has no admitted identity evidence capability");
        expect(directory.resolveOrCreate).not.toHaveBeenCalled();
        expect(sessions.issueFor).not.toHaveBeenCalled();
    });

    it("rejects a Provider's unreviewed phone-control assertion", async () => {
        const { service, directory, sessions } = setup(false, false, true);
        const started = await service.begin("shop");
        await expect(service.complete(started.transactionId, {})).rejects.toThrow("Driver has no admitted identity evidence capability");
        expect(directory.resolveOrCreate).not.toHaveBeenCalled();
        expect(sessions.issueFor).not.toHaveBeenCalled();
    });

    it("keeps link_required pending without a session until a fresh independent account login", async () => {
        const { service, connection, directory, sessions } = setup();
        directory.resolveOrCreate.mockRejectedValueOnce(linkRequired());
        const started = await service.begin("shop");
        let linkId = "";
        try { await service.complete(started.transactionId, {}); }
        catch (error: any) { expect(error.getResponse()).toMatchObject({ code: "link_required", linkId: expect.any(String) }); linkId = error.getResponse().linkId; }
        expect(linkId).toBeTruthy();
        connection.methodKind = "google";
        expect(await service.hasPendingLink(linkId)).toBe(true);
        expect(sessions.issueFor).not.toHaveBeenCalled();
        await expect(service.completePendingLink(linkId, {
            userId: "u1", identityDomainId: "d1", connectionId: "c1", authenticatedAt: new Date(0),
        })).rejects.toThrow("Fresh independent");
        expect(await service.hasPendingLink(linkId)).toBe(true);
        await expect(service.completePendingLink(linkId, {
            userId: "u1", identityDomainId: "d1", connectionId: "c1", authenticatedAt: new Date(Date.now() + 1000),
        })).resolves.toEqual({ linked: true, userId: "u1" });
        expect(directory.linkVerifiedIdentity).toHaveBeenCalledWith("u1", expect.objectContaining({ subject: "subject-1", identityDomainId: "d1" }));
        expect(await service.hasPendingLink(linkId)).toBe(false);
        await expect(service.completePendingLink(linkId, {
            userId: "u1", identityDomainId: "d1", connectionId: "c1", authenticatedAt: new Date(Date.now() + 1000),
        })).rejects.toThrow("Fresh independent");
    });

    it("rejects an in-flight callback when its Realm binding was disabled", async () => {
        const { service, binding, sessions } = setup();
        const started = await service.begin("shop");
        binding.enabled = false;
        await expect(service.complete(started.transactionId, {})).rejects.toThrow("no longer bound");
        expect(sessions.issueFor).not.toHaveBeenCalled();
    });

    it("exposes configured and bound OIDC without requiring a confidential-client Secret", async () => {
        const { service, connection, binding, credentials } = setup();
        connection.connectionKey = "google-main";
        connection.methodKind = "google";
        connection.credentialRef = "authcred_google";
        connection.publicConfig = googlePublicConfig({ clientId: "web.apps.googleusercontent.com", redirectUri: "https://api.example.com/api/auth/callback" });
        credentials.resolve.mockResolvedValue({ clientSecret: "server-only" });
        const config = await service.publicConfig("shop");
        expect(config.methods).toEqual([expect.objectContaining({ connectionKey: "google-main", kind: "google", displayOrder: 0 })]);
        expect(JSON.stringify(config)).not.toContain("server-only");
        expect(JSON.stringify(config)).not.toContain("accounts.google.com");
        credentials.resolve.mockResolvedValueOnce({});
        expect((await service.publicConfig("shop")).methods).toEqual(config.methods);
        expect((await service.publicConfig("shop")).version).toBe(config.version);
        binding.enabled = false;
        expect((await service.publicConfig("shop")).methods).toEqual([]);
        expect((await service.publicConfig("shop")).version).not.toBe(config.version);
        binding.enabled = true;
        connection.enabled = false;
        expect((await service.publicConfig("shop")).methods).toEqual([]);
        connection.enabled = true;
        connection.resourceKind = "test";
        expect((await service.publicConfig("shop")).methods).toEqual([]);
        connection.resourceKind = "standard";
        connection.archivedAt = new Date();
        expect((await service.publicConfig("shop")).methods).toEqual([]);
    });

    it("keeps an unclassified OIDC method outside public config", async () => {
        const { service } = setup();
        expect((await service.publicConfig("shop")).methods).toEqual([]);
    });

    it('exposes an adapter-described custom kind through the same published Realm path', async () => {
        const { service, connection } = setup();
        connection.connectionKey = 'company-sso'; connection.methodKind = 'corporate-sso'; connection.displayName = 'Company SSO';
        connection.publicConfig = { issuer: 'https://sso.example', clientId: 'company', redirectUri: 'https://api.example/api/auth/callback' };
        expect((await service.publicConfig('shop')).methods).toEqual([{ connectionKey: 'company-sso', kind: 'corporate-sso', slug: 'corporate-sso', name: 'Company SSO', icon: 'custom', mode: 'redirect', displayOrder: 0 }]);
    });

    it('preserves optional adapter logos in published config and its public version', async () => {
        const { service, connection } = setup();
        connection.methodKind = 'corporate-sso';
        const logo = { url: 'https://assets.example/company.svg', darkUrl: '/company-dark.svg' };
        const described = { kind: 'corporate-sso', slug: 'corporate-sso', name: 'Company SSO', icon: 'custom', logo, mode: 'redirect' as const };
        jest.spyOn((service as any).sources, 'describePublicMethod').mockResolvedValue(described);
        const config = await service.publicConfig('shop');
        expect(config.methods).toEqual([expect.objectContaining({ connectionKey: 'mock', logo })]);
        described.logo = { ...logo, url: 'https://assets.example/new-company.svg' };
        expect((await service.publicConfig('shop')).version).not.toBe(config.version);
    });

    it('returns a stable public order and version when bindings have equal display orders', async () => {
        const connections = ['microsoft', 'apple', 'company-sso'].map(connectionKey => ({
            connectionId: connectionKey, connectionKey, driverKey: 'generic-oidc', methodKind: 'corporate-sso',
            displayName: connectionKey, enabled: true,
            publicConfig: { issuer: 'https://sso.example', clientId: 'company', redirectUri: 'https://api.example/api/auth/callback' },
        }));
        const bindings = connections.map(connection => ({ connectionId: connection.connectionId, enabled: true,
            displayOrder: connection.connectionKey === 'company-sso' ? 1 : 0 }));
        const runtime = new AuthProviderRuntimeService(
            { findOne: jest.fn(async ({ where }: any) => connections.find(row => row.connectionId === where.connectionId)) } as any,
            { findOne: jest.fn(async () => ({ realmId: 'r1', realmKey: 'shop', enabled: true })) } as any,
            { find: jest.fn(async () => bindings) } as any,
            applicationRows() as any, { has: jest.fn(() => true) } as any,
            {} as any, {} as any, {} as any, {} as any, fixtureSources({} as any),
            { establishSession: jest.fn() } as any,
        );
        const first = await runtime.publicConfig('shop');
        expect(first.methods.map(method => method.connectionKey)).toEqual(['apple', 'microsoft', 'company-sso']);
        bindings.reverse();
        expect(await runtime.publicConfig('shop')).toEqual(first);
    });

    it("publishes each explicitly configured Realm's own methods across shared and separate Domains", async () => {
        const realms = [
            { realmId: "a", realmKey: "shared-a", identityDomainId: "shared", name: "A", enabled: true },
            { realmId: "b", realmKey: "shared-b", identityDomainId: "shared", name: "B", enabled: true },
            { realmId: "c", realmKey: "isolated", identityDomainId: "separate", name: "C", enabled: true },
        ];
        const config = { version: 1, loginIdentifiers: ["username"], registrationEnabled: true, password: { minimumLength: 8, maximumLength: 128 }, recoveryEnabled: false, requireVerifiedIdentifier: false };
        const connections = [
            { connectionId: "p1", connectionKey: "password-a", driverKey: "local-password", methodKind: "password", enabled: true, resourceKind: "standard", publicConfig: config },
            { connectionId: "p2", connectionKey: "password-b", driverKey: "local-password", methodKind: "password", enabled: true, resourceKind: "standard", publicConfig: config },
        ];
        const bindings = [
            { realmId: "a", connectionId: "p1", enabled: true, displayOrder: 0 },
            { realmId: "b", connectionId: "p2", enabled: true, displayOrder: 0 },
            { realmId: "c", connectionId: "p2", enabled: true, displayOrder: 0 },
        ];
        const runtime = new AuthProviderRuntimeService(
            { findOne: jest.fn(async ({ where }: any) => connections.find((row) => row.connectionId === where.connectionId && row.enabled) || null) } as any,
            { findOne: jest.fn(async ({ where }: any) => realms.find((row) => row.realmKey === where.realmKey && row.enabled) || null) } as any,
            { find: jest.fn(async ({ where }: any) => bindings.filter((row) => row.realmId === where.realmId && row.enabled)) } as any,
            applicationRows() as any,
            { has: jest.fn(() => true) } as any,
            {} as any, {} as any, {} as any, {} as any, fixtureSources({} as any),
            { establishSession: jest.fn() } as any,
        );
        expect((await runtime.publicConfig("shared-a")).methods.map((method) => method.connectionKey)).toEqual(["password-a"]);
        expect((await runtime.publicConfig("shared-b")).methods.map((method) => method.connectionKey)).toEqual(["password-b"]);
        expect((await runtime.publicConfig("isolated")).methods.map((method) => method.connectionKey)).toEqual(["password-b"]);
        await expect(runtime.publicConfig("not-configured")).rejects.toThrow("not found or disabled");
    });

    it("normalizes SQLite numeric connection IDs before caching and completing a transaction", async () => {
        const { service, stateStore, sessions, connection, binding } = setup();
        connection.connectionId = 7;
        binding.connectionId = 7;
        const started = await service.begin("shop");
        expect(stateStore.putTransaction).toHaveBeenCalledWith(
            started.transactionId,
            expect.objectContaining({ connectionId: "7" }),
            expect.any(Number),
        );
        await service.complete(started.transactionId, {});
        expect(sessions.issueFor).toHaveBeenCalledWith(
            expect.anything(), expect.anything(), "7", "generic-oidc", undefined, expect.any(Date), undefined, undefined, undefined,
            { issuer: "https://issuer.test", subject: "subject-1" },
        );
    });

    it("publishes only enabled standard Realm methods and exposes a safe local credential descriptor", async () => {
        const registry = new AuthProviderRegistry();
        registry.initialize([{ driverKey: "local-password", begin: async () => ({ mode: "form" }), complete: async () => ({ connectionId: "local-1", issuer: "mosaic://local/default-client-users", subject: "client-user:1", authenticatedAt: new Date(), evidence: { protocol: "local-password" } }) }]);
        const local = {
            connectionId: "local-1",
            connectionKey: "username-password",
            driverKey: "local-password",
            methodKind: "password",
            enabled: true,
            resourceKind: "standard",
            publicConfig: {
                version: 1,
                loginIdentifiers: ["username", "email"],
                registrationEnabled: true,
                password: { minimumLength: 8, maximumLength: 128 },
                recoveryEnabled: false,
                requireVerifiedIdentifier: false,
            },
        };
        const hidden = { connectionId: "test-1", connectionKey: "test-only", driverKey: "local-password", enabled: true, resourceKind: "test", publicConfig: local.publicConfig };
        const service = new AuthProviderRuntimeService(
            { findOne: jest.fn(async ({ where }: any) => where.connectionId === "test-1" ? hidden : local) } as any,
            { findOne: jest.fn(async () => ({ realmId: "r1", realmKey: "shop", identityDomainId: "d1", enabled: true })) } as any,
            { find: jest.fn(async () => [{ realmId: "r1", connectionId: "local-1", enabled: true, displayOrder: 0 }, { realmId: "r1", connectionId: "test-1", enabled: true, displayOrder: 1 }]) } as any,
            applicationRows() as any,
            registry,
            {} as any,
            {} as any,
            {} as any,
            {} as any, fixtureSources({} as any),
            { establishSession: jest.fn() } as any,
        );
        await expect(service.publicConfig("shop")).resolves.toMatchObject({ methods: [expect.objectContaining({
            connectionKey: "username-password",
            kind: "password",
            credentialRequest: expect.objectContaining({ identifierKinds: ["username"], password: { minimumLength: 8, maximumLength: 128 } }),
        })] });
        local.publicConfig.loginIdentifiers = ["email"];
        await expect(service.publicConfig("shop")).resolves.toMatchObject({ methods: [] });
    });

    it("runs local-password through the same Runtime, identity directory and platform session chain", async () => {
        const state = new Map<string, any>();
        const verify = jest.fn(async () => ({ connectionId: "local-1", issuer: "mosaic://local/default-client-users", subject: "client-user:9", userId: "9" }));
        const registry = new AuthProviderRegistry();
        registry.initialize([new LocalPasswordDriver({ verify } as any)]);
        const connection = {
            connectionId: "local-1", connectionKey: "username-password", driverKey: "local-password", enabled: true,
            publicConfig: { version: 1, loginIdentifiers: ["username"], registrationEnabled: true, password: { minimumLength: 8, maximumLength: 128 }, recoveryEnabled: false, requireVerifiedIdentifier: false },
        };
        const directory: any = { resolveOrCreate: jest.fn(async () => ({ userId: "9", status: "active" })) };
        const sessions: any = { issueFor: jest.fn(async () => ({ accessToken: "platform", refreshToken: "refresh", expiresIn: 60, sessionId: "sid" })) };
        const runtime = new AuthProviderRuntimeService(
            { findOne: jest.fn(async () => connection) } as any,
            { findOne: jest.fn(async () => ({ realmId: "r1", realmKey: "shop", identityDomainId: "domain-1", enabled: true })) } as any,
            { find: jest.fn(async () => [{ realmId: "r1", connectionId: "local-1", enabled: true, isDefault: true }]), findOne: jest.fn(async () => ({ realmId: "r1", connectionId: "local-1", enabled: true, isDefault: true })) } as any,
            { create: jest.fn((row: any) => row), save: jest.fn(async (row: any) => row), findOne: jest.fn(async () => ({ status: "pending" })), manager: { getRepository: jest.fn(() => ({ findOne: jest.fn(async ({ where }: any) => where?.applicationKey ? { applicationKey: where.applicationKey, enabled: true, completionPolicyRef: where.applicationKey === "admin-app" ? "admin-prebind" : "client-jit" } : null) })) } } as any,
            registry,
            { getTransaction: jest.fn(async (id: string) => state.get(id) || null), claimTransaction: jest.fn(async () => true), releaseTransaction: jest.fn(async () => undefined), putTransaction: jest.fn(async (id: string, value: any) => { state.set(id, value); return true; }), consumeTransaction: jest.fn(async (id: string) => { const value = state.get(id); state.delete(id); return value || null; }), discardProviderState: jest.fn(async () => undefined) } as any,
            { resolve: jest.fn(async () => ({})) } as any,
            directory,
            sessions, fixtureSources({ resolve: jest.fn(async () => ({})) } as any),
            { establishSession: jest.fn() } as any,
        );
        const started = await runtime.begin("shop", "username-password");
        expect(started).toMatchObject({ mode: "form", credentialRequest: expect.objectContaining({ providerKind: "username-password" }) });
        await runtime.complete(started.transactionId, { values: { identifier: "native-user", password: "secure-password" } }, "127.0.0.1");
        expect(verify).toHaveBeenCalledWith(expect.objectContaining({ connectionId: "local-1" }), "domain-1", "shop", "127.0.0.1", expect.anything(), { identifier: "native-user", password: "secure-password" });
        expect(directory.resolveOrCreate).toHaveBeenCalledWith(expect.objectContaining({ issuer: "mosaic://local/default-client-users", subject: "client-user:9" }));
        expect(sessions.issueFor).toHaveBeenCalledWith(
            expect.objectContaining({ userId: "9" }), expect.anything(), "local-1", "local-password", undefined, expect.any(Date), undefined, undefined, undefined, undefined,
        );
    });

    it("rejects an archived Connection even if an old binding still exists", async () => {
        const { service, connection } = setup();
        connection.archivedAt = new Date();
        await expect(service.begin("shop", "mock")).rejects.toThrow("not found or disabled");
    });

    it("requires an explicit key before a test-only Connection can begin authentication", async () => {
        const { service, connection } = setup();
        connection.resourceKind = "test";
        await expect(service.begin("shop")).rejects.toThrow("no enabled standard connection");
        await expect(service.begin("shop", "mock")).resolves.toMatchObject({ mode: "form" });
    });

    it("consumes a WeChat mini-program code transaction before a replay can reach the Driver", async () => {
        const stateRows = new Map<string, any>();
        const complete = jest.fn(async () => ({ connectionId: "wechat-1", issuer: "https://wechat.open.tencent.com/wechat-mini-code/wx", subject: "openid", authenticatedAt: new Date(), evidence: { protocol: "wechat-mini-code" } }));
        const registry = new AuthProviderRegistry();
        registry.initialize([{ driverKey: "wechat-mini", begin: async () => ({ mode: "form" }), complete }]);
        const connection = { connectionId: "wechat-1", connectionKey: "wechat", driverKey: "wechat-mini", enabled: true, publicConfig: {} } as any;
        const service = new AuthProviderRuntimeService(
            { findOne: jest.fn(async () => connection) } as any,
            { findOne: jest.fn(async () => ({ realmId: "realm-1", realmKey: "shop", identityDomainId: "domain-1", enabled: true })) } as any,
            { find: jest.fn(async () => [{ realmId: "realm-1", connectionId: "wechat-1", enabled: true, isDefault: true }]), findOne: jest.fn(async () => ({ realmId: "realm-1", connectionId: "wechat-1", enabled: true })) } as any,
            { create: jest.fn((row: any) => row), save: jest.fn(async (row: any) => row), findOne: jest.fn(async () => ({ status: "pending" })), manager: { getRepository: jest.fn(() => ({ findOne: jest.fn(async ({ where }: any) => where?.applicationKey ? { applicationKey: where.applicationKey, enabled: true, completionPolicyRef: where.applicationKey === "admin-app" ? "admin-prebind" : "client-jit" } : null) })) } } as any,
            registry,
            {
                getTransaction: jest.fn(async (id: string) => stateRows.get(id) || null), claimTransaction: jest.fn(async () => true), releaseTransaction: jest.fn(async () => undefined), putTransaction: jest.fn(async (id: string, value: any) => { stateRows.set(id, value); return true; }),
                consumeTransaction: jest.fn(async (id: string) => { const value = stateRows.get(id); stateRows.delete(id); return value || null; }),
                discardTransaction: jest.fn(async () => undefined),
                putProviderState: jest.fn(async () => true),
                consumeProviderState: jest.fn(async () => null),
                discardProviderState: jest.fn(async () => undefined),
            } as any,
            { resolve: jest.fn(async () => ({})) } as any,
            { resolveOrCreate: jest.fn(async () => ({ userId: "u1", status: "active" })) } as any,
            { issueFor: jest.fn(async () => ({ accessToken: "platform", refreshToken: "refresh", expiresIn: 60, sessionId: "sid" })) } as any, fixtureSources({ resolve: jest.fn(async () => ({})) } as any),
            { establishSession: jest.fn() } as any,
        );
        const started = await service.begin("shop");
        await service.complete(started.transactionId, { code: "wx-login-code" });
        await expect(service.complete(started.transactionId, { code: "wx-login-code" })).rejects.toThrow("missing");
        expect(complete).toHaveBeenCalledTimes(1);
    });

    it("routes a strict-audience Auth0 SPA access token through the optional Driver exchange", async () => {
        const state = new Map<string, any>();
        const accessExchange = jest.fn(async (_connection: any, tx: any) => ({ connectionId: tx.connectionId, issuer: "https://auth0.example", subject: "auth0-user", authenticatedAt: new Date(), expiresAt: new Date(Date.now() + 60_000), evidence: { protocol: "oidc-access-token-exchange" } }));
        const registry = new AuthProviderRegistry();
        registry.initialize([{ driverKey: "generic-oidc", begin: async () => ({ mode: "form" }), complete: async () => { throw new Error("code flow should not run"); }, completeAccessToken: accessExchange }]);
        const runtime = new AuthProviderRuntimeService(
            { findOne: jest.fn(async () => ({ connectionId: "c1", connectionKey: "auth0", driverKey: "generic-oidc", enabled: true, publicConfig: {} })) } as any,
            { findOne: jest.fn(async () => ({ realmId: "r1", realmKey: "shop", identityDomainId: "d1", enabled: true })) } as any,
            { find: jest.fn(async () => [{ realmId: "r1", connectionId: "c1", enabled: true, isDefault: true }]), findOne: jest.fn(async () => ({ realmId: "r1", connectionId: "c1", enabled: true, isDefault: true })) } as any,
            { create: jest.fn((row: any) => row), save: jest.fn(async (row: any) => row), findOne: jest.fn(async () => ({ status: "pending" })), manager: { getRepository: jest.fn(() => ({ findOne: jest.fn(async ({ where }: any) => where?.applicationKey ? { applicationKey: where.applicationKey, enabled: true, completionPolicyRef: where.applicationKey === "admin-app" ? "admin-prebind" : "client-jit" } : null) })) } } as any,
            registry,
            { getTransaction: jest.fn(async (id: string) => state.get(id) || null), claimTransaction: jest.fn(async () => true), releaseTransaction: jest.fn(async () => undefined), putTransaction: jest.fn(async (id: string, value: any) => { state.set(id, value); return true; }), consumeTransaction: jest.fn(async (id: string) => { const value = state.get(id); state.delete(id); return value || null; }), discardProviderState: jest.fn(async () => undefined) } as any,
            { resolve: jest.fn(async () => ({})) } as any,
            { resolveOrCreate: jest.fn(async () => ({ userId: "u1", status: "active" })) } as any,
            { issueFor: jest.fn(async () => ({ accessToken: "platform", refreshToken: "refresh", expiresIn: 60, sessionId: "sid" })) } as any, fixtureSources({ resolve: jest.fn(async () => ({})) } as any),
            { establishSession: jest.fn() } as any,
        );
        const started = await runtime.begin("shop");
        await runtime.complete(started.transactionId, { accessToken: "auth0-api-token" });
        expect(accessExchange).toHaveBeenCalled();
    });
});
