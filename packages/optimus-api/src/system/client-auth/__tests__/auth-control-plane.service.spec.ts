import { AuthControlPlaneService } from "../auth-control-plane.service";

describe("AuthControlPlaneService", () => {
    function setup() {
        const connections: any[] = [];
        const realms: any[] = [];
        const bindings: any[] = [];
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
                update: jest.fn(async (where: any, update: any) => { rows.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value)).forEach((row) => Object.assign(row, update)); }),
                find: jest.fn(async () => rows),
            };
            repository.manager = { transaction: jest.fn(async (callback: any) => callback({ getRepository: () => repository })) };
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
            describePublicMethod: jest.fn(async () => ({ kind: 'federated', displayName: 'Fixture login', mode: 'redirect' })) } as any;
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
            providerRegistry, sources,
        );
        return { service, connections, realms, bindings, domains, sessions: (service as any).sessions, serviceRegistry, credentials, providerRegistry, sources };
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
        expect(sessions.revokeByRealmConnection).toHaveBeenCalledWith("1", "1");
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
        expect(sessions.revokeByRealmConnection).toHaveBeenCalledWith(String(realm.realmId), String(second.connectionId));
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
});
