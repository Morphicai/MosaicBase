import { AuthProviderRuntimeService } from "../auth-provider-runtime.service";
import { AuthProviderRegistry } from "../auth-provider-registry.service";
import { LocalPasswordDriver } from "../local-password.provider";

describe("AuthProviderRuntimeService", () => {
    function setup() {
        const state = new Map<string, any>();
        const realm = { realmId: "r1", realmKey: "shop", identityDomainId: "d1", enabled: true } as any;
        const connection = { connectionId: "c1", connectionKey: "mock", driverKey: "generic-oidc", enabled: true, publicConfig: {} } as any;
        const binding = { realmId: "r1", connectionId: "c1", enabled: true, isDefault: true, displayOrder: 0 } as any;
        const realms: any = { findOne: jest.fn(async () => realm) };
        const connections: any = { findOne: jest.fn(async ({ where }: any) => where.connectionKey ? connection : connection) };
        const bindings: any = { find: jest.fn(async () => [binding]), findOne: jest.fn(async () => binding) };
        const transactions: any = {
            create: jest.fn((input: any) => input),
            save: jest.fn(async (input: any) => input),
            findOne: jest.fn(async ({ where }: any) => ({ transactionId: where.transactionId, status: "pending" })),
        };
        const registry = new AuthProviderRegistry();
        registry.initialize([{
            driverKey: "generic-oidc",
            begin: async () => ({ kind: "challenge", transactionContext: { fixture: true } }),
            complete: async (_connection, transaction, input) => {
                if (input.replay) throw new Error("replay");
                return { connectionId: transaction.connectionId, issuer: "https://issuer.test", subject: "subject-1", authenticatedAt: new Date(), evidence: { protocol: "fixture" }, profile: { email: "external@example.com" } };
            },
        }]);
        const stateStore: any = {
            putTransaction: jest.fn(async (id: string, payload: any) => { state.set(id, payload); return true; }),
            consumeTransaction: jest.fn(async (id: string) => state.has(id) ? state.delete(id) || null : null),
        };
        // Map.delete returns a boolean, so return the saved payload explicitly in the test double.
        stateStore.consumeTransaction = jest.fn(async (id: string) => { const value = state.get(id); state.delete(id); return value || null; });
        const credentials: any = { resolve: jest.fn(async () => ({})) };
        const directory: any = { resolveOrCreate: jest.fn(async () => ({ userId: "u1", status: "active" })) };
        const sessions: any = { issueFor: jest.fn(async () => ({ accessToken: "platform", refreshToken: "refresh", expiresIn: 60, sessionId: "sid" })) };
        const service = new AuthProviderRuntimeService(connections, realms, bindings, transactions, registry, stateStore, credentials, directory, sessions);
        return { service, stateStore, directory, sessions, connection, binding };
    }

    it("keeps Provider output behind directory and platform session issuance", async () => {
        const { service, stateStore, directory, sessions } = setup();
        const started = await service.begin("shop");
        expect(started.kind).toBe("challenge");
        const completed = await service.complete(started.transactionId, {});
        expect(completed.tokens.accessToken).toBe("platform");
        expect(directory.resolveOrCreate).toHaveBeenCalledWith(expect.objectContaining({ issuer: "https://issuer.test", subject: "subject-1" }));
        expect(sessions.issueFor).toHaveBeenCalled();
        expect(stateStore.consumeTransaction).toHaveBeenCalledWith(started.transactionId);
        await expect(service.complete(started.transactionId, {})).rejects.toThrow("missing");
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
        expect(sessions.issueFor).toHaveBeenCalledWith(expect.anything(), expect.anything(), "7", "generic-oidc", undefined);
    });

    it("publishes only enabled standard Realm methods and exposes a safe local credential descriptor", async () => {
        const registry = new AuthProviderRegistry();
        registry.initialize([{ driverKey: "local-password", begin: async () => ({ kind: "credential-request" }), complete: async () => ({ connectionId: "local-1", issuer: "optimus://local/default-client-users", subject: "client-user:1", authenticatedAt: new Date(), evidence: { protocol: "local-password" } }) }]);
        const local = {
            connectionId: "local-1",
            connectionKey: "username-password",
            driverKey: "local-password",
            enabled: true,
            resourceKind: "standard",
            publicConfig: {
                version: 1,
                loginIdentifiers: ["email"],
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
            {} as any,
            registry,
            {} as any,
            {} as any,
            {} as any,
            {} as any,
        );
        await expect(service.methods("shop")).resolves.toEqual([expect.objectContaining({
            connectionKey: "username-password",
            provider: "username-password",
            credentialRequest: expect.objectContaining({ identifierKinds: ["email"], password: { minimumLength: 8, maximumLength: 128 } }),
        })]);
    });

    it("runs local-password through the same Runtime, identity directory and platform session chain", async () => {
        const state = new Map<string, any>();
        const verify = jest.fn(async () => ({ connectionId: "local-1", issuer: "optimus://local/default-client-users", subject: "client-user:9", userId: "9" }));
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
            { create: jest.fn((row: any) => row), save: jest.fn(async (row: any) => row), findOne: jest.fn(async () => ({ status: "pending" })) } as any,
            registry,
            { putTransaction: jest.fn(async (id: string, value: any) => { state.set(id, value); return true; }), consumeTransaction: jest.fn(async (id: string) => { const value = state.get(id); state.delete(id); return value || null; }), discardProviderState: jest.fn(async () => undefined) } as any,
            { resolve: jest.fn(async () => ({})) } as any,
            directory,
            sessions,
        );
        const started = await runtime.begin("shop", "username-password");
        expect(started).toMatchObject({ kind: "credential-request", challenge: expect.objectContaining({ providerKind: "username-password" }) });
        await runtime.complete(started.transactionId, { identifier: "native-user", password: "secure-password" }, "127.0.0.1");
        expect(verify).toHaveBeenCalledWith(expect.objectContaining({ connectionId: "local-1" }), "domain-1", "shop", "127.0.0.1", expect.anything(), { identifier: "native-user", password: "secure-password" });
        expect(directory.resolveOrCreate).toHaveBeenCalledWith(expect.objectContaining({ issuer: "optimus://local/default-client-users", subject: "client-user:9" }));
        expect(sessions.issueFor).toHaveBeenCalledWith(expect.objectContaining({ userId: "9" }), expect.anything(), "local-1", "local-password", undefined);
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
        await expect(service.begin("shop", "mock")).resolves.toMatchObject({ kind: "challenge" });
    });

    it("consumes a WeChat mini-program code transaction before a replay can reach the Driver", async () => {
        const stateRows = new Map<string, any>();
        const complete = jest.fn(async () => ({ connectionId: "wechat-1", issuer: "https://wechat.open.tencent.com/wechat-mini-code/wx", subject: "openid", authenticatedAt: new Date(), evidence: { protocol: "wechat-mini-code" } }));
        const registry = new AuthProviderRegistry();
        registry.initialize([{ driverKey: "wechat-mini", begin: async () => ({ kind: "credential-request" }), complete }]);
        const connection = { connectionId: "wechat-1", connectionKey: "wechat", driverKey: "wechat-mini", enabled: true, publicConfig: {} } as any;
        const service = new AuthProviderRuntimeService(
            { findOne: jest.fn(async () => connection) } as any,
            { findOne: jest.fn(async () => ({ realmId: "realm-1", realmKey: "shop", identityDomainId: "domain-1", enabled: true })) } as any,
            { find: jest.fn(async () => [{ realmId: "realm-1", connectionId: "wechat-1", enabled: true, isDefault: true }]) } as any,
            { create: jest.fn((row: any) => row), save: jest.fn(async (row: any) => row), findOne: jest.fn(async () => ({ status: "pending" })) } as any,
            registry,
            {
                putTransaction: jest.fn(async (id: string, value: any) => { stateRows.set(id, value); return true; }),
                consumeTransaction: jest.fn(async (id: string) => { const value = stateRows.get(id); stateRows.delete(id); return value || null; }),
                discardTransaction: jest.fn(async () => undefined),
                putProviderState: jest.fn(async () => true),
                consumeProviderState: jest.fn(async () => null),
                discardProviderState: jest.fn(async () => undefined),
            } as any,
            { resolve: jest.fn(async () => ({})) } as any,
            { resolveOrCreate: jest.fn(async () => ({ userId: "u1", status: "active" })) } as any,
            { issueFor: jest.fn(async () => ({ accessToken: "platform", refreshToken: "refresh", expiresIn: 60, sessionId: "sid" })) } as any,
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
        registry.initialize([{ driverKey: "generic-oidc", begin: async () => ({ kind: "credential-request" }), complete: async () => { throw new Error("code flow should not run"); }, completeAccessToken: accessExchange }]);
        const runtime = new AuthProviderRuntimeService(
            { findOne: jest.fn(async () => ({ connectionId: "c1", connectionKey: "auth0", driverKey: "generic-oidc", enabled: true, publicConfig: {} })) } as any,
            { findOne: jest.fn(async () => ({ realmId: "r1", realmKey: "shop", identityDomainId: "d1", enabled: true })) } as any,
            { find: jest.fn(async () => [{ realmId: "r1", connectionId: "c1", enabled: true, isDefault: true }]), findOne: jest.fn(async () => ({ realmId: "r1", connectionId: "c1", enabled: true, isDefault: true })) } as any,
            { create: jest.fn((row: any) => row), save: jest.fn(async (row: any) => row), findOne: jest.fn(async () => ({ status: "pending" })) } as any,
            registry,
            { putTransaction: jest.fn(async (id: string, value: any) => { state.set(id, value); return true; }), consumeTransaction: jest.fn(async (id: string) => { const value = state.get(id); state.delete(id); return value || null; }), discardProviderState: jest.fn(async () => undefined) } as any,
            { resolve: jest.fn(async () => ({})) } as any,
            { resolveOrCreate: jest.fn(async () => ({ userId: "u1", status: "active" })) } as any,
            { issueFor: jest.fn(async () => ({ accessToken: "platform", refreshToken: "refresh", expiresIn: 60, sessionId: "sid" })) } as any,
        );
        const started = await runtime.begin("shop");
        await runtime.complete(started.transactionId, { accessToken: "auth0-api-token" });
        expect(accessExchange).toHaveBeenCalled();
    });
});
