import { AuthControlPlaneService } from "../auth-control-plane.service";

describe("AuthControlPlaneService", () => {
    function setup() {
        const connections: any[] = [];
        const realms: any[] = [];
        const bindings: any[] = [];
        const repo = (rows: any[]) => ({
            findOne: jest.fn(async ({ where }: any) => rows.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null),
            create: jest.fn((input: any) => ({ ...input, connectionId: input.connectionId || String(rows.length + 1), realmId: input.realmId || String(rows.length + 1), realmConnectionId: String(rows.length + 1) })),
            save: jest.fn(async (row: any) => { if (!rows.includes(row)) rows.push(row); return row; }),
            update: jest.fn(async (where: any, update: any) => { rows.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value)).forEach((row) => Object.assign(row, update)); }),
            find: jest.fn(async () => rows),
        }) as any;
        const serviceRegistry = { findOne: jest.fn(async () => null) } as any;
        const credentials = {
            create: jest.fn(async () => ({ credentialRef: "authcred_new", version: 1 })),
            rotate: jest.fn(async (credentialRef: string) => ({ credentialRef, version: 2 })),
        } as any;
        const service = new AuthControlPlaneService(
            repo(connections), repo(realms), repo(bindings),
            {
                findOne: jest.fn(async ({ where }: any) => where.identityDomainId === "domain-1" ? { identityDomainId: "domain-1", domainKey: "legacy", name: "Legacy", ownerScope: "system", enabled: true } : null),
                find: jest.fn(async () => [{ identityDomainId: "domain-1", domainKey: "legacy", name: "Legacy", ownerScope: "system", enabled: true }]),
            } as any,
            serviceRegistry,
            { createLog: jest.fn(async () => null) } as any,
            { revokeByConnection: jest.fn(async () => undefined) } as any,
            credentials,
        );
        return { service, connections, realms, bindings, sessions: (service as any).sessions, serviceRegistry, credentials };
    }

    it("rejects unallowlisted driver and secret-looking public config", async () => {
        const { service } = setup();
        await expect(service.createConnection({ connectionKey: "x", driverKey: "unknown" } as any)).rejects.toThrow("未允许");
        await expect(service.createConnection({ connectionKey: "x", driverKey: "generic-oidc", publicConfig: { clientSecret: "leak" } } as any)).rejects.toThrow("credentialRef");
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

    it("disables bindings and revokes every active session when a Connection is stopped", async () => {
        const { service, connections, bindings, sessions } = setup();
        connections.push({ connectionId: "7", connectionKey: "supabase-main", enabled: true });
        bindings.push({ realmConnectionId: "4", realmId: "r1", connectionId: "7", enabled: true });
        const result = await service.setConnectionStatus("supabase-main", false, "admin-1");
        expect(result.enabled).toBe(false);
        expect(bindings[0].enabled).toBe(false);
        expect(sessions.revokeByConnection).toHaveBeenCalledWith("7");
    });

    it("restores bound login paths when an administrator re-enables a stopped Connection", async () => {
        const { service, connections, bindings, sessions } = setup();
        connections.push({ connectionId: "7", connectionKey: "auth0-main", enabled: false });
        bindings.push({ realmConnectionId: "4", realmId: "r1", connectionId: "7", enabled: false });
        const result = await service.setConnectionStatus("auth0-main", true, "admin-1");
        expect(result.enabled).toBe(true);
        expect(bindings[0].enabled).toBe(true);
        expect(sessions.revokeByConnection).not.toHaveBeenCalled();
    });

    it("heals disabled bindings when enable is repeated after an older partial state", async () => {
        const { service, connections, bindings } = setup();
        connections.push({ connectionId: "7", connectionKey: "auth0-main", enabled: true });
        bindings.push({ realmConnectionId: "4", realmId: "r1", connectionId: "7", enabled: false });
        await service.setConnectionStatus("auth0-main", true, "admin-1");
        expect(bindings[0].enabled).toBe(true);
    });

    it("registers a Remote Provider only when its service has the explicit identity assertion grant", async () => {
        const { service, serviceRegistry } = setup();
        await expect(service.createConnection({
            connectionKey: "private-sso",
            driverKey: "remote-provider",
            publicConfig: { remoteService: "private-sso-service", endpoint: "http://127.0.0.1:39090/assert" },
        } as any)).rejects.toThrow("identity:assert");
        serviceRegistry.findOne.mockResolvedValue({ key: "private-sso-service", enabled: true, grants: ["identity:assert"] });
        await expect(service.createConnection({
            connectionKey: "private-sso",
            driverKey: "remote-provider",
            publicConfig: { remoteService: "private-sso-service", endpoint: "http://127.0.0.1:39090/assert" },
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

    it("resolves historical Realm and built-in password Connection keys during the migration window", async () => {
        const { service, connections, realms } = setup();
        realms.push({ realmId: "realm", realmKey: "default-client", enabled: true });
        connections.push({ connectionId: "password", connectionKey: "username-password", driverKey: "local-password", enabled: true, archivedAt: null });
        await expect(service.bindConnection("legacy-client", { connectionId: "password" }, "admin")).resolves.toMatchObject({ realmKey: "default-client" });
        await expect(service.setConnectionStatus("legacy-local-password", false, "admin")).resolves.toMatchObject({ connectionKey: "username-password", enabled: false });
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
        expect(credentials.rotate).toHaveBeenCalledWith("authcred_current", { clientSecret: "new-secret" }, "admin");
        expect(result).toMatchObject({ connectionKey: "auth0", credentialRef: "authcred_current", credentialVersion: 2, publicConfig: { clientId: "new-client" } });
        expect(JSON.stringify(result)).not.toContain("new-secret");
        expect(connections[0].driverKey).toBe("generic-oidc");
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
