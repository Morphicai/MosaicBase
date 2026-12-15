import { AuthControlPlaneService } from "../auth-control-plane.service";
import { AuthApplicationEntity } from "../entities/auth-application.entity";
import { AuthRealmConnectionEntity } from "../entities/auth-realm-connection.entity";
import { AuthRealmEntity } from "../entities/auth-realm.entity";

describe("AuthControlPlaneService", () => {
    function setup() {
        const connections: any[] = [];
        const realms: any[] = [];
        const bindings: any[] = [];
        const integrations: any[] = [];
        const applications: any[] = [];
        const domains: any[] = [{ identityDomainId: "domain-1", domainKey: "legacy", name: "Legacy", ownerScope: "system", enabled: true }];
        const repo = (rows: any[], primaryField: "connectionId" | "realmId" | "realmConnectionId") => {
            const repository: any = {
                findOne: jest.fn(async ({ where }: any) => rows.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null),
                findOneOrFail: jest.fn(async ({ where }: any) => {
                    const row = rows.find(item => Object.entries(where).every(([key, value]) => item[key] === value));
                    if (!row) throw new Error("Entity not found");
                    return row;
                }),
                create: jest.fn((input: any) => ({ ...input, connectionId: input.connectionId || String(rows.length + 1), realmId: input.realmId || String(rows.length + 1), realmConnectionId: String(rows.length + 1) })),
                save: jest.fn(async (row: any) => {
                    const existing = rows.find((item) => item[primaryField] === row[primaryField]);
                    if (existing) Object.assign(existing, row);
                    else rows.push(row);
                    return existing || row;
                }),
                update: jest.fn(async (where: any, update: any) => {
                    const matches = rows.filter(row => Object.entries(where).every(([key, value]: [string, any]) => {
                        if (value?.type === "not") return row[key] !== value.value;
                        return row[key] === value || (key === "publicationRevision" && (row[key] || 0) === value);
                    }));
                    for (const row of matches) {
                        for (const [key, value] of Object.entries(update)) {
                            row[key] = typeof value === "function" ? (row[key] || 0) + 1 : value;
                        }
                    }
                    return { affected: matches.length };
                }),
                find: jest.fn(async () => rows),
            };
            repository.manager = {
                transaction: jest.fn(async (callback: any) => callback({ getRepository: () => repository })),
                getRepository: jest.fn((entity: any) => {
                    // D9 推导归属要按实体路由：bindings 按 connectionId 过滤,realms 支持 In() 批量查
                    if (entity === AuthRealmConnectionEntity) return {
                        find: jest.fn(async ({ where }: any = {}) => where?.connectionId !== undefined
                            ? bindings.filter((row) => String(row.connectionId) === String(where.connectionId)) : bindings),
                    };
                    if (entity === AuthRealmEntity) return {
                        find: jest.fn(async ({ where }: any = {}) => {
                            const wanted = where?.realmId;
                            const ids: unknown[] = wanted && typeof wanted === "object" && "_value" in wanted ? (wanted as any)._value : wanted !== undefined ? [wanted] : [];
                            return ids.length ? realms.filter((row) => ids.map(String).includes(String(row.realmId))) : realms;
                        }),
                    };
                    if (entity === AuthApplicationEntity) return {
                        find: jest.fn(async () => applications),
                        findOne: jest.fn(async ({ where }: any) => applications.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null),
                        create: jest.fn((input: any) => ({ ...input, applicationId: String(applications.length + 1) })),
                        save: jest.fn(async (row: any) => { applications.push(row); return row; }),
                    };
                    return { find: jest.fn(async () => integrations), findOne: jest.fn(async () => null) };
                }),
            };
            return repository;
        };
        const serviceRegistry = { findOne: jest.fn(async () => null) } as any;
        const credentials = {
            create: jest.fn(async () => ({ credentialRef: "authcred_new", version: 1 })),
            rotate: jest.fn(async (credentialRef: string) => ({ credentialRef, version: 2 })),
            storeForConnection: jest.fn(async (_manager: any, credentialRef: string) => ({ action: credentialRef ? "rotate" : "create",
                metadata: { credentialRef: credentialRef || "authcred_new", version: credentialRef ? 2 : 1, keyVersion: 1 } })),
            recordMutation: jest.fn(async () => undefined),
            resolve: jest.fn(async () => ({ clientSecret: "server-only" })),
        } as any;
        const providerRegistry = { has: jest.fn(() => true) } as any;
        const sources = { check: jest.fn(async () => ({ configuration: "passed", signIn: "passed" })), resolve: jest.fn(async () => ({})),
            defaultMethodKindForDriver: jest.fn((driverKey: string) => driverKey === "feishu-web" ? "feishu" : null),
            describePublicMethod: jest.fn(async () => ({ kind: 'federated', displayName: 'Fixture login', mode: 'redirect' })) } as any;
        const discovery = { invalidate: jest.fn(async () => undefined) } as any;
        const service = new AuthControlPlaneService(
            repo(connections, "connectionId"), repo(realms, "realmId"), repo(bindings, "realmConnectionId"),
            {
                findOne: jest.fn(async ({ where }: any) => domains.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null),
                find: jest.fn(async () => domains),
                create: jest.fn((input: any) => ({ ...input, identityDomainId: `domain-${domains.length + 1}` })),
                save: jest.fn(async (row: any) => { if (!domains.includes(row)) domains.push(row); return row; }),
            } as any,
            serviceRegistry,
            { createLog: jest.fn(async () => null) } as any,
            { revokeByConnection: jest.fn(async () => undefined), revokeByRealmConnection: jest.fn(async () => undefined) } as any,
            credentials,
            providerRegistry, sources, discovery,
        );
        return { service, connections, realms, bindings, domains, integrations, applications, sessions: (service as any).sessions, serviceRegistry, credentials, providerRegistry, sources, discovery };
    }

    it.each([
        ["better-sqlite3", "/tmp/runtime.sqlite", "redis", true, true],
        ["better-sqlite3", ":memory:", "redis", false, true],
        ["better-sqlite3", "/tmp/runtime.sqlite", "memory", true, true],
        ["mysql", "mosaic", "redis", true, false],
    ])("reports %s/%s with %s by its persistence and atomic-state prerequisites", (type, database, cache, ready, single) => {
        const previous = process.env.CACHE_PROVIDER, previousState = process.env.AUTH_STATE_PROVIDER;
        process.env.CACHE_PROVIDER = String(cache);
        delete process.env.AUTH_STATE_PROVIDER;
        try {
            const { service } = setup();
            (service as any).connections.manager.connection = { options: { type, database } };
            expect(service.readiness()).toMatchObject({ productionReady: ready, requiresSingleInstance: single, authStateProvider: "database", atomicState: database !== ":memory:" });
        } finally {
            if (previous === undefined) delete process.env.CACHE_PROVIDER; else process.env.CACHE_PROVIDER = previous;
            if (previousState === undefined) delete process.env.AUTH_STATE_PROVIDER; else process.env.AUTH_STATE_PROVIDER = previousState;
        }
    });

    it("imports without publishing, allows publication before optional trial and distinguishes binding pause/revoke", async () => {
        const { service, connections, realms, bindings, sessions, sources } = setup();
        connections.push({ connectionId: "1", connectionKey: "hosted", driverKey: "generic-oidc", enabled: true });
        realms.push({ realmId: "1", realmKey: "app", enabled: true });
        await service.bindConnection("app", { connectionId: "1", enabled: false });
        expect(bindings[0].enabled).toBe(false);
        expect(sources.resolve).not.toHaveBeenCalled();
        await service.updateBinding("app", "hosted", { enabled: true });
        await service.updateBinding("app", "hosted", { enabled: false, sessionAction: "pause" });
        expect(bindings[0].sessionVersion || 1).toBe(1);
        expect(sessions.revokeByRealmConnection).not.toHaveBeenCalled();
        await service.updateBinding("app", "hosted", { enabled: false, sessionAction: "revoke" });
        expect(bindings[0].sessionVersion).toBe(2);
        expect(sessions.revokeByRealmConnection).toHaveBeenCalledWith("1", "1", 2);
    });

    it("rejects unallowlisted driver and secret-looking public config", async () => {
        const { service, providerRegistry, connections } = setup();
        await expect(service.createConnection({ connectionKey: "x", driverKey: "unknown" } as any)).rejects.toThrow("未允许");
        await expect(service.createConnection({ connectionKey: "legacy-accounts", driverKey: "legacy-external" } as any))
            .rejects.toThrow("未允许");
        providerRegistry.has.mockImplementation((key: string) => key !== "wechat-mini");
        await expect(service.createConnection({ connectionKey: "missing-driver", driverKey: "wechat-mini" } as any))
            .rejects.toThrow("未在当前部署注册");
        expect(connections).toHaveLength(0);
        providerRegistry.has.mockReturnValue(true);
        await expect(service.createConnection({ connectionKey: "x", driverKey: "generic-oidc", publicConfig: { clientSecret: "leak" } } as any)).rejects.toThrow("credentialRef");
    });

    it('applies the admin-entry publish gate and domain re-check on updateBinding re-enable (no bindConnection bypass)', async () => {
        const { service, connections, realms, bindings } = setup();
        // 绕过路径(review 修复 6):双绑定(停用)+ 后补域名声明 + updateBinding 重新启用
        connections.push({ connectionId: "1", connectionKey: "gate-method", driverKey: "generic-oidc", enabled: true,
            publicConfig: { issuer: "https://idp.example.com", clientId: "c", redirectUri: "https://app.example/api/auth/callback" } });
        realms.push({ realmId: "1", realmKey: "app", enabled: true, applicationKey: "client-app" });
        realms.push({ realmId: "2", realmKey: "console", enabled: true, applicationKey: "admin-app" });
        await service.bindConnection("app", { connectionId: "1", enabled: false });
        await service.bindConnection("console", { connectionId: "1", enabled: false });
        // 声明域名(双绑定下 apps={client-app,admin-app} 非 admin-only,声明被接受)
        await service.updateConnectionConfiguration("gate-method", { publicConfig: { loginDomains: ["corp.com"] } }, "admin");
        // 重新启用 admin 绑定 = 重新发布到管理域:域名方式被门禁拒绝,绑定保持停用
        await expect(service.updateBinding("console", "gate-method", { enabled: true })).rejects.toThrow("仅适用于 client");
        expect(bindings.find((b: any) => b.realmId === "2").enabled).toBe(false);
        // 重新启用 client 绑定合法(域名路由本就面向 client-app)
        await service.updateBinding("app", "gate-method", { enabled: true });
        expect(bindings.find((b: any) => b.realmId === "1").enabled).toBe(true);
    });

    it('does not expose a verified path when its adapter cannot describe an executable public method', async () => {
        const { service, connections, realms, bindings, sources } = setup();
        connections.push({ connectionId: '1', connectionKey: 'company', driverKey: 'generic-oidc', methodKind: 'corporate-sso', enabled: true });
        realms.push({ realmId: '1', realmKey: 'app', enabled: true });
        await service.bindConnection('app', { connectionId: '1', enabled: false });
        sources.describePublicMethod.mockResolvedValueOnce(null);
        await expect(service.updateBinding('app', 'company', { enabled: true })).rejects.toThrow('no executable public method');
        expect(bindings[0].enabled).toBe(false);
    });

    it("defaults OIDC to hosted login and accepts Google only with a trusted credential reference", async () => {
        const { service, credentials } = setup();
        credentials.getMetadata = jest.fn(async () => ({ credentialRef: "authcred_google", version: 1 }));
        const legacy = await service.createConnection({ connectionKey: "old-oidc", driverKey: "generic-oidc", publicConfig: { issuer: "https://issuer.example" } } as any);
        expect(legacy.methodKind).toBe("federated");
        const googleConfig = { issuer: "https://accounts.google.com", discoveryUrl: "https://accounts.google.com/.well-known/openid-configuration", scope: "openid profile email", clientId: "web.apps.googleusercontent.com", redirectUri: "https://api.example.com/api/auth/callback" };
        await expect(service.createConnection({ connectionKey: "bad-google", driverKey: "generic-oidc", methodKind: "google", publicConfig: googleConfig } as any)).rejects.toThrow("Credential Store");
        const google = await service.createConnection({ connectionKey: "google-main", driverKey: "generic-oidc", methodKind: "google", credentialRef: "authcred_google", publicConfig: googleConfig } as any);
        expect(google.methodKind).toBe("google");
        expect(credentials.getMetadata).toHaveBeenCalledWith("authcred_google");
        const auth0Google = await service.createConnection({
            connectionKey: "auth0-google", driverKey: "generic-oidc", methodKind: "google", credentialRef: "authcred_google",
            publicConfig: {
                issuer: "https://tenant.us.auth0.com/", discoveryUrl: "https://tenant.us.auth0.com/.well-known/openid-configuration",
                scope: "openid profile email", clientId: "auth0-client", redirectUri: "https://api.example.com/api/auth/callback", connection: "google-oauth2",
            },
        } as any);
        expect(auth0Google.methodKind).toBe("google");
    });

    it("shows a redacted Google readiness reason in the administrator summary", async () => {
        const { service, connections, realms, bindings, sources } = setup();
        const config = { issuer: "https://accounts.google.com", discoveryUrl: "https://accounts.google.com/.well-known/openid-configuration", scope: "openid profile email", clientId: "web.apps.googleusercontent.com", redirectUri: "https://api.example.com/api/auth/callback" };
        connections.push({ connectionId: "1", connectionKey: "google", driverKey: "generic-oidc", methodKind: "google", enabled: true, publicConfig: config, credentialRef: "authcred_google" });
        realms.push({ realmId: "2", realmKey: "shop", enabled: true });
        bindings.push({ realmId: "2", connectionId: "1", enabled: true });
        const readySummary = await service.summary();
        expect(readySummary.connections).toEqual([expect.objectContaining({ readiness: { ready: true } })]);
        expect(readySummary.bindings[0].connection.readiness).toEqual({ ready: true });
        sources.check.mockResolvedValueOnce({ configuration: "passed", signIn: "pending", reasonCode: "trial_optional" });
        const summary = await service.summary();
        expect(summary.connections).toEqual([expect.objectContaining({ readiness: { ready: false, reason: "trial_optional" } })]);
        expect(summary.bindings[0].connection.readiness).toEqual({ ready: false, reason: "trial_optional" });
        expect(JSON.stringify(summary)).not.toContain("server-only");
    });

    it("publishes methods to application entries and derives outward domain from publish records (D9)", async () => {
        const { service, realms } = setup();
        // 方式不持标量归属:创建时不定域,对外归属按发布关系推导(未发布即 client)
        const clientConn = await service.createConnection({ connectionKey: "client-oidc", driverKey: "generic-oidc", publicConfig: { issuer: "https://issuer.example" } } as any);
        expect(clientConn).toMatchObject({ entryDomain: "client", applicationKeys: ["client-app"] });
        const adminConn = await service.createConnection({ connectionKey: "admin-feishu", driverKey: "generic-oidc", publicConfig: { issuer: "https://issuer.example" } } as any);
        await service.createRealm({ realmKey: "shop", name: "Shop", identityDomainId: "domain-1" });
        const consoleRealm = await service.createRealm({ realmKey: "console", name: "Console", identityDomainId: "domain-1", entryDomain: "admin" });
        expect(consoleRealm).toMatchObject({ entryDomain: "admin", applicationKey: "admin-app" });
        // 发布规则(关卡②):声明域名或内置密码的方式不能发布到管理端应用入口
        const domainMethod = await service.createConnection({ connectionKey: "domain-oidc", driverKey: "generic-oidc",
            publicConfig: { issuer: "https://issuer.example", clientId: "c", redirectUri: "https://app.example/cb", loginDomains: ["corp.com"] } } as any);
        await expect(service.bindConnection("console", { connectionId: String(domainMethod.connectionId) })).rejects.toThrow("登录域名");
        const password = await service.createConnection({ connectionKey: "pwd", driverKey: "local-password" } as any);
        await expect(service.bindConnection("console", { connectionId: String(password.connectionId) })).rejects.toThrow("内置密码");
        // 普通方式可发布到管理端入口;发布后对外归属推导为 admin
        await service.bindConnection("console", { connectionId: String(adminConn.connectionId) });
        await service.bindConnection("shop", { connectionId: String(clientConn.connectionId) });
        const summary = await service.summary();
        expect((summary.realms as any[]).find((realm: any) => realm.realmKey === "console")).toMatchObject({ entryDomain: "admin" });
        expect((summary.realms as any[]).find((realm: any) => realm.realmKey === "shop")).toMatchObject({ entryDomain: "client" });
        expect((summary.connections as any[]).find((connection: any) => connection.connectionKey === "admin-feishu")).toMatchObject({ entryDomain: "admin", applicationKeys: ["admin-app"] });
        expect((summary.connections as any[]).find((connection: any) => connection.connectionKey === "client-oidc")).toMatchObject({ entryDomain: "client" });
        expect(realms).toHaveLength(2);
    });

    it("keeps the Feishu App Secret write-only: credential store only, never echoed by reads", async () => {
        const { service, credentials } = setup();
        // 试图把 App Secret 放进 publicConfig 一律拒绝,只能走 runtimeSecret → op_auth_credential。
        await expect(service.createConnection({ connectionKey: "feishu-plain", driverKey: "feishu-web", publicConfig: { appId: "cli_x", appSecret: "plain" } } as any)).rejects.toThrow("credentialRef");
        const created = await service.createConnection({
            connectionKey: "feishu-admin", driverKey: "feishu-web", methodKind: "feishu",
            publicConfig: { appId: "cli_x", redirectUri: "http://localhost:8084/api/auth/callback", subject: "union_id" },
            runtimeSecret: { appSecret: "fs-plain-secret" },
        } as any);
        expect(credentials.storeForConnection).toHaveBeenCalled();
        expect(created).toMatchObject({ driverKey: "feishu-web", credentialRef: "authcred_new" });
        const summary = await service.summary();
        const serialized = JSON.stringify([created, summary]);
        expect(serialized).not.toContain("fs-plain-secret");
        expect(serialized).not.toContain("server-only");
    });

    it("derives methodKind for single-method drivers when omitted (feishu-web → feishu)", async () => {
        const { service, sources } = setup();
        // live 验收发现的缺口:onboarding/控制面创建 feishu Connection 不传 methodKind 时
        // 方式永远发布不了(绑定期才报「无公开方法描述符」);创建期必须按 Driver 清单推导。
        const created = await service.createConnection({
            connectionKey: "feishu-derived", driverKey: "feishu-web",
            publicConfig: { appId: "cli_x", redirectUri: "http://localhost:8084/api/auth/callback" },
            runtimeSecret: { appSecret: "fs-derived-secret" },
        } as any);
        expect(sources.defaultMethodKindForDriver).toHaveBeenCalledWith("feishu-web");
        expect(created.methodKind).toBe("feishu");
        // 多方法/未知 Driver 推导为 null 时保持原行为(不捏造种类)
        const unknown = await service.createConnection({
            connectionKey: "oidc-plain", driverKey: "generic-oidc", publicConfig: { issuer: "https://issuer.example" },
        } as any);
        expect(unknown.methodKind).toBe("federated");
    });

    it("returns only safe Connection metadata and rejects duplicate binding", async () => {
        const { service, connections, realms, bindings } = setup();
        const connection = await service.createConnection({ connectionKey: "auth0-main", driverKey: "generic-oidc", credentialRef: "authcred_demo", publicConfig: { issuer: "https://issuer" } });
        expect(connection).not.toHaveProperty("secret");
        await service.createRealm({ realmKey: "shop-web", name: "Shop", identityDomainId: "domain-1" });
        const connectionId = String(connection.connectionId);
        await service.bindConnection("shop-web", { connectionId, isDefault: true });
        await expect(service.bindConnection("shop-web", { connectionId })).rejects.toThrow("already bound");
        expect(connections).toHaveLength(1);
        expect(realms).toHaveLength(1);
        expect(bindings).toHaveLength(1);
    });

    it("reorders and disables one Realm binding without changing another Connection", async () => {
        const { service, bindings, sessions } = setup();
        const first = await service.createConnection({ connectionKey: "google-a", driverKey: "generic-oidc", publicConfig: { issuer: "https://issuer.example" } } as any);
        const second = await service.createConnection({ connectionKey: "google-b", driverKey: "generic-oidc", publicConfig: { issuer: "https://issuer.example" } } as any);
        const realm = await service.createRealm({ realmKey: "shop", name: "Shop", identityDomainId: "domain-1" });
        await service.bindConnection("shop", { connectionId: String(first.connectionId), isDefault: true, displayOrder: 10 });
        await service.bindConnection("shop", { connectionId: String(second.connectionId), displayOrder: 20 });
        expect(bindings.map((row) => row.displayOrder)).toEqual([10, 20]);
        await service.updateBinding("shop", "google-b", { enabled: true, isDefault: true, displayOrder: 0 });
        expect(bindings[0].isDefault).toBe(false);
        expect(bindings[1]).toMatchObject({ enabled: true, isDefault: true, displayOrder: 0 });
        await service.updateBinding("shop", "google-b", { enabled: false });
        expect(bindings[1]).toMatchObject({ enabled: false, isDefault: false });
        expect(sessions.revokeByRealmConnection).toHaveBeenCalledWith(String(realm.realmId), String(second.connectionId), 2);
        await expect(service.updateBinding("shop", "google-b", { enabled: false, isDefault: true })).rejects.toThrow("cannot be default");
    });

    it("lets administrators create an independent Domain and choose it per Realm", async () => {
        const { service, domains, realms } = setup();
        const independent = await service.createIdentityDomain({ domainKey: "isolated-users", name: "Isolated users" }, "admin");
        expect(independent).toMatchObject({ domainKey: "isolated-users", identityDomainId: "domain-2" });
        await expect(service.createIdentityDomain({ domainKey: "isolated-users", name: "Duplicate" }, "admin"))
            .rejects.toThrow("already exists");
        await service.createRealm({ realmKey: "shared-a", name: "A", identityDomainId: "domain-1" });
        await service.createRealm({ realmKey: "shared-b", name: "B", identityDomainId: "domain-1" });
        await service.createRealm({ realmKey: "isolated", name: "C", identityDomainId: "domain-2" });
        expect(domains).toHaveLength(2);
        expect(realms.map((realm) => realm.identityDomainId)).toEqual(["domain-1", "domain-1", "domain-2"]);
        await expect(service.createRealm({ realmKey: "unknown", name: "Unknown", identityDomainId: "domain-99" }))
            .rejects.toThrow("not found or disabled");
    });

    it("requires explicit Domain trust before enabling an email auto-link source", async () => {
        const { service } = setup();
        await expect(service.updateIdentityDomainLinkPolicy("legacy", { policy: {
            version: 1, trustedEmailSources: [], autoLinkEmailSources: ["reviewed-microsoft"], unverifiedEmailAction: "pending",
        } })).rejects.toThrow("policy is invalid");
        const updated = await service.updateIdentityDomainLinkPolicy("legacy", { policy: {
            version: 1, trustedEmailSources: ["google-id-token", "reviewed-microsoft"],
            autoLinkEmailSources: ["google-id-token", "reviewed-microsoft"], unverifiedEmailAction: "pending",
        } });
        expect(updated.linkPolicy).toMatchObject({ autoLinkEmailSources: ["google-id-token", "reviewed-microsoft"] });
        expect((await service.summary()).identityDomains).toEqual([expect.objectContaining({
            domainKey: "legacy", linkPolicy: expect.objectContaining({ unverifiedEmailAction: "pending" }),
        })]);
    });

    it("merges an administrator-owned completion redirect into an existing Realm", async () => {
        const { service, realms } = setup();
        realms.push({
            realmId: "r1",
            realmKey: "portal",
            name: "Portal",
            identityDomainId: "domain-1",
            publicConfig: { appId: "portal" },
            enabled: true,
        });
        const updated = await service.updateRealm("portal", {
            publicConfig: { completionRedirectUri: "https://portal.example/" },
        });
        expect(updated.publicConfig).toEqual({ appId: "portal", completionRedirectUri: "https://portal.example/" });
    });

    it("keeps phone mode explicit and unpublished until a real sender and recovery path are ready", async () => {
        const { service } = setup();
        await expect(service.createRealm({ realmKey: "phone-first", name: "Phone", identityDomainId: "domain-1", publicConfig: { phoneLoginMode: "preferred" } }))
            .rejects.toThrow("独立恢复 Connection");
        await service.createRealm({ realmKey: "phone-first", name: "Phone", identityDomainId: "domain-1", publicConfig: {
            phoneLoginMode: "preferred", phoneRecoveryConnectionKey: "google-main",
        } });
        const summary = await service.summary();
        expect(summary.realms).toEqual([expect.objectContaining({
            realmKey: "phone-first", phoneLogin: expect.objectContaining({ mode: "preferred", ready: false }),
        })]);
        await expect(service.updateRealm("phone-first", { publicConfig: { phoneLoginMode: "unsafe" } }))
            .rejects.toThrow("手机登录模式无效");
    });

    it("uses the global Connection kill switch without rewriting Realm choices", async () => {
        const { service, connections, bindings, sessions } = setup();
        connections.push({ connectionId: "7", connectionKey: "supabase-main", enabled: true });
        bindings.push({ realmConnectionId: "4", realmId: "r1", connectionId: "7", enabled: true });
        const result = await service.setConnectionStatus("supabase-main", false, "admin-1");
        expect(result.enabled).toBe(false);
        expect(bindings[0].enabled).toBe(true);
        expect(sessions.revokeByConnection).toHaveBeenCalledWith("7");
    });

    it("preserves a Realm's disabled binding when the global Connection is re-enabled", async () => {
        const { service, connections, bindings, sessions } = setup();
        connections.push({ connectionId: "7", connectionKey: "auth0-main", enabled: false });
        bindings.push({ realmConnectionId: "4", realmId: "r1", connectionId: "7", enabled: false });
        const result = await service.setConnectionStatus("auth0-main", true, "admin-1");
        expect(result.enabled).toBe(true);
        expect(bindings[0].enabled).toBe(false);
        expect(sessions.revokeByConnection).not.toHaveBeenCalled();
    });

    it("does not reopen an intentionally disabled binding on repeated enable", async () => {
        const { service, connections, bindings } = setup();
        connections.push({ connectionId: "7", connectionKey: "auth0-main", enabled: true });
        bindings.push({ realmConnectionId: "4", realmId: "r1", connectionId: "7", enabled: false });
        await service.setConnectionStatus("auth0-main", true, "admin-1");
        expect(bindings[0].enabled).toBe(false);
    });

    it("registers a Remote Provider only when its service has the explicit identity assertion grant", async () => {
        const { service, serviceRegistry } = setup();
        await expect(service.createConnection({
            connectionKey: "private-sso",
            driverKey: "remote-provider",
            publicConfig: { remoteService: "private-sso-service", endpoint: "http://127.0.0.1:39090/credentials/complete", issuer: "https://private-sso.example/", jwksUrl: "http://127.0.0.1:39090/jwks" },
        } as any)).rejects.toThrow("identity:assert");
        serviceRegistry.findOne.mockResolvedValue({ key: "private-sso-service", enabled: true, grants: ["identity:assert"] });
        await expect(service.createConnection({
            connectionKey: "private-sso",
            driverKey: "remote-provider",
            publicConfig: { remoteService: "private-sso-service", endpoint: "http://127.0.0.1:39090/credentials/complete", issuer: "https://private-sso.example/", jwksUrl: "http://127.0.0.1:39090/jwks" },
        } as any)).resolves.toMatchObject({ driverKey: "remote-provider" });
    });

    it("returns topology summaries without credential values and rejects nested secret config", async () => {
        const { service, connections, realms, bindings } = setup();
        connections.push({ connectionId: "1", connectionKey: "supabase-main", driverKey: "supabase-jwks", credentialRef: "authcred_safe", credentialVersion: 2, publicConfig: { issuer: "https://project.supabase.co/auth/v1", audience: "authenticated" }, enabled: true });
        realms.push({ realmId: "2", realmKey: "shop-web", name: "Shop", identityDomainId: "domain-1", publicConfig: null, sessionPolicy: null, enabled: true });
        bindings.push({ realmConnectionId: "3", realmId: "2", connectionId: "1", enabled: true, isDefault: true, displayOrder: 0, bindingConfig: null });
        const topology = await service.summary();
        expect(JSON.stringify(topology)).toContain("authcred_safe");
        expect(JSON.stringify(topology)).not.toContain("encryptedPayload");
        await expect(service.createConnection({ connectionKey: "nested-secret", driverKey: "supabase-jwks", publicConfig: { oauth: { clientSecret: "never" } } } as any)).rejects.toThrow("oauth.clientSecret");
        await expect(service.createConnection({ connectionKey: "auth0-spa", driverKey: "generic-oidc", publicConfig: { issuer: "https://tenant.example", clientId: "client", redirectUri: "https://app.example/callback", accessTokenAudience: "https://api.example" } } as any)).resolves.toMatchObject({ connectionKey: "auth0-spa" });
    });

    it("archives a Connection reversibly, hides test resources, and restores only as disabled", async () => {
        const { service, connections, bindings, sessions } = setup();
        connections.push(
            { connectionId: "standard", connectionKey: "auth0-main", driverKey: "generic-oidc", enabled: true, resourceKind: "standard", archivedAt: null },
            { connectionId: "test", connectionKey: "auth0-e2e", driverKey: "generic-oidc", enabled: true, resourceKind: "test", archivedAt: null },
        );
        bindings.push({ realmConnectionId: "binding", realmId: "realm", connectionId: "standard", enabled: true });
        const summary = await service.summary();
        expect(summary.connections).toHaveLength(1);
        expect((summary.connections as any[])[0].connectionKey).toBe("auth0-main");
        expect(await service.testConnections()).toHaveLength(1);

        await service.archiveConnection("auth0-main", "admin");
        expect(connections[0].archivedAt).toBeInstanceOf(Date);
        expect(connections[0].enabled).toBe(false);
        expect(bindings[0].enabled).toBe(false);
        expect(sessions.revokeByConnection).toHaveBeenCalledWith("standard");
        expect((await service.summary()).connections).toHaveLength(0);
        expect(await service.archivedConnections()).toHaveLength(1);

        await service.restoreConnection("auth0-main", "admin");
        expect(connections[0].archivedAt).toBeNull();
        expect(connections[0].enabled).toBe(false);
        await expect(service.setConnectionStatus("auth0-main", true, "admin")).resolves.toMatchObject({ enabled: true });
    });

    it("requires canonical Realm and built-in password Connection keys", async () => {
        const { service, connections, realms } = setup();
        realms.push({ realmId: "realm", realmKey: "default-client", enabled: true });
        connections.push({ connectionId: "password", connectionKey: "username-password", driverKey: "local-password", enabled: true, archivedAt: null });
        await expect(service.bindConnection("legacy-client", { connectionId: "password" }, "admin")).rejects.toThrow("not found");
        await expect(service.setConnectionStatus("legacy-local-password", false, "admin")).rejects.toThrow("not found");
        await expect(service.bindConnection("default-client", { connectionId: "password" }, "admin")).resolves.toMatchObject({ realmKey: "default-client" });
    });

    it("replaces Auth0 public configuration and rotates only write-only Credential metadata", async () => {
        const { service, connections, credentials } = setup();
        connections.push({
            connectionId: "auth0", connectionKey: "auth0", driverKey: "generic-oidc", enabled: true,
            credentialRef: "authcred_current", credentialVersion: 1,
            publicConfig: { issuer: "https://old.example/", clientId: "old-client", redirectUri: "http://localhost:8084/api/auth/callback" },
        });
        const result = await service.updateConnectionConfiguration("auth0", {
            publicConfig: { issuer: "https://tenant.us.auth0.com/", clientId: "new-client", redirectUri: "http://localhost:8084/api/auth/callback" },
            runtimeSecret: { clientSecret: "new-secret" },
        }, "admin");
        expect(credentials.storeForConnection).toHaveBeenCalledWith(expect.anything(), "authcred_current", { clientSecret: "new-secret" }, "admin");
        expect(credentials.recordMutation).toHaveBeenCalledWith(expect.objectContaining({ action: "rotate" }), "admin");
        expect(result).toMatchObject({ connectionKey: "auth0", credentialRef: "authcred_current", credentialVersion: 2, publicConfig: { clientId: "new-client" } });
        expect(JSON.stringify(result)).not.toContain("new-secret");
        expect(connections[0].driverKey).toBe("generic-oidc");
    });

    it("preserves Auth0 Google Social protocol and Credential when editing its Application without a new Secret", async () => {
        const { service, connections, credentials } = setup();
        const publicConfig = {
            issuer: "https://tenant.us.auth0.com/",
            discoveryUrl: "https://tenant.us.auth0.com/.well-known/openid-configuration",
            clientId: "old-web-app", redirectUri: "http://localhost:8084/api/auth/callback",
            connection: "google-oauth2", scope: "openid profile email",
        };
        connections.push({
            connectionId: "auth0-google", connectionKey: "auth0-google", driverKey: "generic-oidc", methodKind: "google",
            enabled: true, credentialRef: "authcred_auth0_google", credentialVersion: 3, publicConfig,
        });
        const result = await service.updateConnectionConfiguration("auth0-google", {
            publicConfig: { ...publicConfig, clientId: "new-web-app" },
        }, "admin");
        expect(result).toMatchObject({
            driverKey: "generic-oidc", methodKind: "google", credentialRef: "authcred_auth0_google", credentialVersion: 3,
            publicConfig: { issuer: publicConfig.issuer, discoveryUrl: publicConfig.discoveryUrl,
                connection: "google-oauth2", scope: "openid profile email", clientId: "new-web-app" },
        });
        expect(credentials.rotate).not.toHaveBeenCalled();
        await expect(service.updateConnectionConfiguration("auth0-google", { publicConfig: {
            issuer: "https://accounts.google.com",
            discoveryUrl: "https://accounts.google.com/.well-known/openid-configuration",
            scope: "openid profile email", clientId: "direct-google-id",
            redirectUri: publicConfig.redirectUri,
            connection: null,
        } }, "admin")).rejects.toThrow("身份来源不能通过编辑配置切换");
        expect(connections[0].publicConfig.connection).toBe("google-oauth2");
    });

    it("accepts only bounded local-password Policy and supplies the secure default", async () => {
        const { service, connections } = setup();
        await expect(service.createConnection({ connectionKey: "username-password", driverKey: "local-password" } as any)).resolves.toMatchObject({
            publicConfig: expect.objectContaining({ version: 1, password: { minimumLength: 8, maximumLength: 128 } }),
        });
        await expect(service.updateConnectionConfiguration("username-password", {
            publicConfig: {
                version: 1,
                loginIdentifiers: ["email"],
                registrationEnabled: true,
                password: { minimumLength: 12, maximumLength: 128 },
                recoveryEnabled: false,
                requireVerifiedIdentifier: false,
            },
        }, "admin")).resolves.toMatchObject({ publicConfig: expect.objectContaining({ loginIdentifiers: ["email"] }) });
        await expect(service.updateConnectionConfiguration("username-password", {
            publicConfig: { version: 1, loginIdentifiers: ["email"], registrationEnabled: true, password: { minimumLength: 1, maximumLength: 128 }, recoveryEnabled: false, requireVerifiedIdentifier: false, rateLimitDisabled: true },
        }, "admin")).rejects.toThrow("minimumLength");
        expect(connections[0].publicConfig.password.minimumLength).toBe(12);
    });

    describe("login domain routing policy", () => {
        const oidcConfig = (extra: Record<string, unknown> = {}) => ({
            issuer: "https://idp.example.com", clientId: "client-1",
            redirectUri: "https://app.example.com/api/auth/callback", ...extra,
        });

        it("normalizes declared login domains on creation and defaults enforcement off", async () => {
            const { service, connections } = setup();
            const created = await service.createConnection({ connectionKey: "corp-idp", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["Corp.COM"] }) } as any);
            expect(created.publicConfig).toMatchObject({ loginDomains: ["corp.com"], ssoEnforced: false });
            expect(connections[0].publicConfig.loginDomains).toEqual(["corp.com"]);
        });

        it("rejects invalid domains, enforcement without domains, and admin-published declarations", async () => {
            const { service, connections } = setup();
            await expect(service.createConnection({ connectionKey: "bad-wildcard", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["*.corp.com"] }) } as any)).rejects.toThrow("格式无效");
            await expect(service.createConnection({ connectionKey: "bad-port", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["corp.com:443"] }) } as any)).rejects.toThrow("格式无效");
            await expect(service.createConnection({ connectionKey: "enforce-no-domain", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ ssoEnforced: true }) } as any)).rejects.toThrow("至少声明一个登录域名");
            await expect(service.createConnection({ connectionKey: "enforce-at-create", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["corp.com"], ssoEnforced: true }) } as any)).rejects.toThrow("不能直接开启强制 SSO");
            // 管理域拒受理(D9):方式只发布到管理端应用入口后,再写域名声明被拒
            const adminOnly = await service.createConnection({ connectionKey: "admin-domain", driverKey: "generic-oidc",
                publicConfig: { issuer: "https://idp.example.com" } } as any);
            await service.createRealm({ realmKey: "console", name: "Console", identityDomainId: "domain-1", entryDomain: "admin" });
            await service.bindConnection("console", { connectionId: String(adminOnly.connectionId), enabled: false });
            await expect(service.updateConnectionConfiguration("admin-domain",
                { publicConfig: oidcConfig({ loginDomains: ["corp.com"] }) })).rejects.toThrow("仅适用于 client");
            expect(connections).toHaveLength(1);
        });

        it("enforces cross-connection uniqueness, releases on disable, and blocks conflicting re-enable", async () => {
            const { service, connections } = setup();
            await service.createConnection({ connectionKey: "corp-a", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["corp.com", "mail.corp.com"] }) } as any);
            await expect(service.createConnection({ connectionKey: "corp-b", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["MAIL.Corp.com"] }) } as any)).rejects.toThrow("corp-a");
            await service.createConnection({ connectionKey: "corp-b", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["corp-b.com"] }) } as any);
            await expect(service.updateConnectionConfiguration("corp-b",
                { publicConfig: oidcConfig({ loginDomains: ["corp.com"] }) }, "admin")).rejects.toThrow("corp-a");
            const selfEdit = await service.updateConnectionConfiguration("corp-b",
                { publicConfig: oidcConfig({ loginDomains: ["corp-b.com", "team.corp-b.com"] }) }, "admin");
            expect((selfEdit.publicConfig as any).loginDomains).toEqual(["corp-b.com", "team.corp-b.com"]);
            // 停用即释放:同名域名可被其它 Connection 声明
            await service.setConnectionStatus("corp-a", false, "admin");
            await service.createConnection({ connectionKey: "corp-c", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["corp.com"] }) } as any);
            // 重新启用时撞名被拒绝,且原状态不变
            await expect(service.setConnectionStatus("corp-a", true, "admin")).rejects.toThrow("corp-c");
            expect(connections.find((row: any) => row.connectionKey === "corp-a").enabled).toBe(false);
        });

        it("merges configuration updates: omitted keys survive, null deletes (no silent policy wipe)", async () => {
            const { service, connections } = setup();
            await service.createConnection({ connectionKey: "corp-merge", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["corp.com"] }) } as any);
            connections[0].readinessSnapshot = { lastSuccessfulAuthAt: new Date().toISOString(), status: "passed" };
            await service.updateConnectionConfiguration("corp-merge", { publicConfig: { ssoEnforced: true } }, "admin");
            // enforced 期间纯策略变更:锁定字段按合并后有效值对比,不误伤(此前全量替换会误报变更)
            const afterPolicy = await service.updateConnectionConfiguration("corp-merge",
                { publicConfig: { loginDomains: ["corp.com", "mail.corp.com"] } }, "admin");
            expect(afterPolicy.publicConfig).toMatchObject({ issuer: "https://idp.example.com", redirectUri: "https://app.example.com/api/auth/callback", clientId: "client-1", loginDomains: ["corp.com", "mail.corp.com"], ssoEnforced: true });
            // 关闭 enforced 后改协议键:消费策略保留(此前全量替换会静默删掉 loginDomains/ssoEnforced)
            await service.updateConnectionConfiguration("corp-merge", { publicConfig: { ssoEnforced: false } }, "admin");
            const afterProtocol = await service.updateConnectionConfiguration("corp-merge",
                { publicConfig: { clientId: "client-2" } }, "admin");
            expect(afterProtocol.publicConfig).toMatchObject({ clientId: "client-2", issuer: "https://idp.example.com", loginDomains: ["corp.com", "mail.corp.com"], ssoEnforced: false });
            // 显式 null 删除键:策略归一为零声明(等效释放域名);协议键不受影响
            const afterDelete = await service.updateConnectionConfiguration("corp-merge",
                { publicConfig: { loginDomains: null } }, "admin");
            expect((afterDelete.publicConfig as any).loginDomains ?? []).toEqual([]);
            expect((afterDelete.publicConfig as any).issuer).toBe("https://idp.example.com");
        });

        it("isolates domain uniqueness per application: partner-app and client-app may declare the same domain (identity-application-model)", async () => {
            const { service, connections } = setup();
            // client-app 侧方式声明 corp.com(未发布=潜在 client-app 方式,与既有锁定语义一致)
            await service.createConnection({ connectionKey: "client-corp", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["corp.com"] }) } as any);
            // 注册第三应用 + 其 Realm;同域名跨应用互不冲突(此前二分实现会误拒/误占位)
            await service.createApplication({ applicationKey: "partner-app", name: "Partner", sessionIssuerRef: "client-session", completionPolicyRef: "client-jit" }, "admin");
            await service.createRealm({ realmKey: "partner", name: "Partner", identityDomainId: "domain-1", applicationKey: "partner-app" } as any);
            const partnerCorp = await service.createConnection({ connectionKey: "partner-corp", driverKey: "generic-oidc",
                publicConfig: oidcConfig({}) } as any);
            await service.bindConnection("partner", { connectionId: String(partnerCorp.connectionId), enabled: true }, "admin");
            const crossApp = await service.updateConnectionConfiguration("partner-corp",
                { publicConfig: { loginDomains: ["corp.com", "mail.corp.com"] } }, "admin");
            expect((crossApp.publicConfig as any).loginDomains).toEqual(["corp.com", "mail.corp.com"]);
            // 同应用内仍然唯一:第二个 partner 方式声明同域名被拒
            const partner2 = await service.createConnection({ connectionKey: "partner-corp-2", driverKey: "generic-oidc",
                publicConfig: oidcConfig({}) } as any);
            await service.bindConnection("partner", { connectionId: String(partner2.connectionId), enabled: true }, "admin");
            await expect(service.updateConnectionConfiguration("partner-corp-2",
                { publicConfig: { loginDomains: ["corp.com"] } }, "admin")).rejects.toThrow("corp.com");
            // 发布期复核:带声明的未发布方式不能经发布绕进有同名声明的应用
            const orphan = await service.createConnection({ connectionKey: "orphan-corp", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["mail.corp.com"] }) } as any);
            await expect(service.bindConnection("partner", { connectionId: String(orphan.connectionId), enabled: true }, "admin"))
                .rejects.toThrow("不能发布到同一应用");
        });

        it("gates enforcement on a proven successful login and a live check, and locks IdP fields while enforced", async () => {
            const { service, connections, sources } = setup();
            await service.createConnection({ connectionKey: "corp-idp", driverKey: "generic-oidc",
                publicConfig: oidcConfig({ loginDomains: ["corp.com"] }) } as any);
            const enforcedConfig = { publicConfig: oidcConfig({ loginDomains: ["corp.com"], ssoEnforced: true }) };
            await expect(service.updateConnectionConfiguration("corp-idp", enforcedConfig, "admin"))
                .rejects.toThrow("成功的试登录或真实登录");
            connections[0].readinessSnapshot = { lastSuccessfulAuthAt: new Date().toISOString(), status: "passed" };
            sources.check.mockResolvedValueOnce({ configuration: "failed", signIn: "unavailable", reasonCode: "oidc_configuration_invalid" });
            await expect(service.updateConnectionConfiguration("corp-idp", enforcedConfig, "admin"))
                .rejects.toThrow("oidc_configuration_invalid");
            const enforced = await service.updateConnectionConfiguration("corp-idp", {
                publicConfig: oidcConfig({ loginDomains: ["corp.com", "mail.corp.com"], ssoEnforced: true }),
            }, "admin");
            expect(enforced.publicConfig).toMatchObject({ ssoEnforced: true, loginDomains: ["corp.com", "mail.corp.com"] });
            // 生效期间锁定 issuer/clientId/redirectUri;关闭后可自由变更
            await expect(service.updateConnectionConfiguration("corp-idp", {
                publicConfig: oidcConfig({ loginDomains: ["corp.com"], ssoEnforced: true, issuer: "https://idp2.example.com" }),
            }, "admin")).rejects.toThrow("不允许变更");
            const unlocked = await service.updateConnectionConfiguration("corp-idp", {
                publicConfig: oidcConfig({ loginDomains: ["corp.com"], ssoEnforced: false, issuer: "https://idp2.example.com" }),
            }, "admin");
            expect((unlocked.publicConfig as any).issuer).toBe("https://idp2.example.com");
        });
    });
});
