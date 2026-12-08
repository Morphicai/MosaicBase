import { McpService } from "./mcp.service";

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
    const service = new McpService({} as any, {} as any, oauth as any, {} as any, {} as any, {} as any, {} as any);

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
