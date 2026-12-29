import { McpService } from "./mcp.service";
import { McpToolsRegistry } from "./mcp-tools.registry";

function response() {
    const headers: Record<string, string> = {};
    return {
        headers,
        statusCode: 200,
        body: undefined as any,
        set(name: string, value: string) { headers[name] = value; return this; },
        setHeader(name: string, value: string) { headers[name] = value; return this; },
        on() { return this; },
        status(code: number) { this.statusCode = code; return this; },
        json(value: unknown) { this.body = value; return this; },
    };
}

describe("MCP bearer middleware", () => {
    const oauth = {
        resource: "https://cms.example.com/mcp",
        issuer: "https://cms.example.com",
        verifyAccessToken: jest.fn(),
    };
    const service = new McpService({} as any, {} as any, oauth as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any, {} as any);

    beforeEach(() => { oauth.verifyAccessToken.mockReset(); });

    it("returns 401 and resource metadata for an invalid token", async () => {
        oauth.verifyAccessToken.mockResolvedValue(null);
        const req: any = { headers: { authorization: "Bearer invalid" } };
        const res: any = response();
        const next = jest.fn();
        await service.bearerMiddleware()(req, res, next);
        expect(res.statusCode).toBe(401);
        expect(res.headers["WWW-Authenticate"]).toContain("resource_metadata=");
        expect(res.body.error).toBe("invalid_token");
        expect(next).not.toHaveBeenCalled();
    });

    it("passes a current OAuth access token to the transport", async () => {
        oauth.verifyAccessToken.mockResolvedValue({ clientId: "client", scopes: ["platform:content:read"], expiresAt: Math.floor(Date.now() / 1000) + 60 });
        const req: any = { headers: { authorization: "Bearer valid" } };
        const res: any = response();
        const next = jest.fn();
        await service.bearerMiddleware()(req, res, next);
        expect(next).toHaveBeenCalled();
        expect(req.auth.extra.oauth.clientId).toBe("client");
    });
});

describe("MCP deployment audit extraction", () => {
    it("keeps setup calls out of the existing deployment handler", async () => {
        const lifecycle = { execute: jest.fn() };
        const setup = { execute: jest.fn(async () => ({ state: 'CREDENTIAL_STORED' })) };
        const service = new McpService(new McpToolsRegistry(), { log: jest.fn() } as any, {
            verifyAccessToken: async () => ({ userId: "user-1", credentialVersion: 0, clientId: "client-1", grantId: "grant-1", scopes: ["platform:deploy:bootstrap"] }),
        } as any, {} as any, {} as any, {} as any, { validateUser: async () => ({ id: "user-1", credentialVersion: 0 }) } as any, lifecycle as any, setup as any, {} as any, {} as any);
        await expect(service.callTool("valid", "deploy_advance_setup", {
            flowId: "123e4567-e89b-42d3-a456-426614174000",
            commandId: "123e4567-e89b-42d3-a456-426614174001",
            expectedRevision: 0,
            action: "verify",
        })).resolves.toEqual({ state: "CREDENTIAL_STORED" });
        expect(setup.execute).toHaveBeenCalledWith("deploy_advance_setup", expect.objectContaining({ action: "verify" }),
            expect.objectContaining({ id: "user-1" }), "client-1", ["platform:deploy:bootstrap"], expect.objectContaining({ requestId: expect.any(String) }));
        await expect(service.callTool("valid", "deploy_advance_setup", { action: "verify", token: "canary" }))
            .rejects.toThrow("SETUP_INPUT_INVALID");
        expect(setup.execute).toHaveBeenCalledTimes(1);
        expect(lifecycle.execute).not.toHaveBeenCalled();
    });
    it("logs validated ids and safe result ids without secret inputs or results", async () => {
        const secret = "audit-secret-canary";
        const audit = { log: jest.fn(async () => undefined) };
        const lifecycle = { execute: jest.fn(async () => ({ deploymentId: "9", appId: "1", secret })) };
        const service = new McpService(new McpToolsRegistry(), audit as any, {
            verifyAccessToken: async () => ({ userId: "user-1", credentialVersion: 0, clientId: "client-1", grantId: "grant-1", scopes: ["platform:deploy:write"] }),
        } as any, {} as any, {} as any, {} as any, { validateUser: async () => ({ id: "user-1", credentialVersion: 0 }) } as any, lifecycle as any, {} as any, {} as any, {} as any);
        await service.callTool("valid", "deploy_trigger_deployment", {
            commandId: "123e4567-e89b-42d3-a456-426614174001", appId: "1", envName: "prod", targetId: "2", manifestDigest: "a".repeat(64),
        });
        const entry = (audit.log.mock.calls as any)[0][0];
        expect(entry).toMatchObject({ sub: "user-1", clientId: "client-1", grantId: "grant-1", appId: "1", targetId: "2", envName: "prod", deploymentId: "9",
            commandId: "123e4567-e89b-42d3-a456-426614174001" });
        expect(JSON.stringify(entry)).not.toContain(secret);

        await expect(service.callTool("valid", "deploy_trigger_deployment", {
            commandId: "123e4567-e89b-42d3-a456-426614174002", appId: "1", envName: "prod", targetId: "2", manifestDigest: "a".repeat(64), secret,
        })).rejects.toThrow();
        expect(JSON.stringify((audit.log.mock.calls as any)[1][0])).not.toContain(secret);
        expect(lifecycle.execute).toHaveBeenCalledTimes(1);
    });
});

describe("MCP live authorization for client authentication", () => {
    it("requires a distinct scope and current super administrator on every call", async () => {
        const setup = { execute: jest.fn(async () => ({ realms: [] })) };
        const audit = { log: jest.fn() };
        let scopes = ["platform:site:write"];
        let type = 0;
        const service = new McpService(new McpToolsRegistry(), audit as any, {
            verifyAccessToken: async () => ({ userId: "12", credentialVersion: 0, clientId: "client", grantId: "grant", scopes }),
        } as any, {} as any, {} as any, {} as any, { validateUser: async () => ({ id: "12", credentialVersion: 0, type }) } as any,
        {} as any, {} as any, setup as any, {} as any);
        await expect(service.callTool("valid", "auth_list_setup", {})).rejects.toThrow("insufficient_scope");
        scopes = ["platform:auth:read"];
        await expect(service.callTool("valid", "auth_list_setup", {})).resolves.toEqual({ realms: [] });
        await expect(service.callTool("valid", "auth_create_client_realm", { realmKey: "isolated", displayName: "Isolated" })).rejects.toThrow("insufficient_scope");
        scopes = ["platform:auth:write"];
        type = 1;
        await expect(service.callTool("valid", "auth_create_client_realm", { realmKey: "isolated", displayName: "Isolated" })).rejects.toThrow("AUTH_MANAGEMENT_ACCESS_DENIED");
        expect(setup.execute).toHaveBeenCalledTimes(1);
        expect(audit.log).toHaveBeenLastCalledWith(expect.objectContaining({
            status: "failed", failureCode: "AUTH_MANAGEMENT_ACCESS_DENIED", auth: expect.objectContaining({ realmKey: "isolated" }),
        }));
    });
});

describe("MCP dispatch and audit extraction for service governance", () => {
    it("routes service and portal_domain tools through serviceGovernance with redacted audit metadata", async () => {
        const serviceGovernance = { execute: jest.fn(async () => ({ version: 3, origin: "https://sub.example.test", secret: "canary" })) };
        const audit = { log: jest.fn(async () => undefined) };
        let scopes = ["platform:content:read"];
        const service = new McpService(new McpToolsRegistry(), audit as any, {
            verifyAccessToken: async () => ({ userId: "1", credentialVersion: 0, clientId: "client", grantId: "grant", scopes }),
        } as any, {} as any, {} as any, {} as any, { validateUser: async () => ({ id: "1", account: "admin", credentialVersion: 0, type: 0 }) } as any,
        {} as any, {} as any, {} as any, serviceGovernance as any);
        await expect(service.callTool("valid", "portal_domain_unknown", {})).rejects.toThrow("insufficient_scope");
        scopes = ["platform:service:write"];
        await expect(service.callTool("valid", "portal_domain_publish", {
            expectedVersion: 2,
            configuration: { origin: "https://sub.example.test", defaultApp: null },
        })).resolves.toMatchObject({ version: 3 });
        expect(serviceGovernance.execute).toHaveBeenCalledWith(
            "portal_domain_publish",
            expect.objectContaining({ expectedVersion: 2 }),
            expect.objectContaining({ id: "1", account: "admin" }),
            ["platform:service:write"],
        );
        expect(audit.log).toHaveBeenLastCalledWith(expect.objectContaining({
            status: "success",
            service: { serviceKey: undefined, origin: "https://sub.example.test", requestId: undefined, version: 3, action: "portal_domain_publish" },
        }));
    });
});
