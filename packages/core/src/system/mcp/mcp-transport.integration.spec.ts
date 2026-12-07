import express, { Express } from "express";
import { Server } from "node:http";
import { AddressInfo } from "node:net";
import { HttpException } from "@nestjs/common";
import { McpService } from "./mcp.service";
import { McpToolsRegistry } from "./mcp-tools.registry";

const initialize = {
    jsonrpc: "2.0", id: 1, method: "initialize",
    params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "contract-test", version: "1.0.0" } },
};

describe("MCP Streamable HTTP transport", () => {
    jest.setTimeout(20000);
    let app: Express;
    let server: Server;
    let base: string;
    let content: any;
    let audit: any;

    beforeEach(async () => {
        const oauth = {
            issuer: "https://cms.example.com", resource: "https://cms.example.com/mcp",
            verifyAccessToken: async (token: string) => token === "valid" ? { userId: "1", credentialVersion: 0, scopes: ["platform:content:read"], grantId: "grant-1", clientId: "client-1", expiresAt: Math.floor(Date.now() / 1000) + 3600 } : null,
        };
        content = {
            managementScope: async () => ({ kind: "site", key: "site" }),
            principalOf: (user: unknown) => user,
            listModels: jest.fn(async () => []),
            getModel: jest.fn(async () => { throw new HttpException({ failureCode: "CONTENT_REVISION_CONFLICT" }, 409); }),
        };
        audit = { log: jest.fn(async () => undefined) };
        const service = new McpService(new McpToolsRegistry(), audit, oauth as any, content, { validateUser: async () => ({ id: "1", credentialVersion: 0, perms: ["*"] }) } as any);
        app = express();
        app.use("/mcp", service.bearerMiddleware());
        app.all("/mcp", (req, res) => void service.handleRequest(req, res));
        server = app.listen(0, "127.0.0.1");
        await new Promise<void>(resolve => server.once("listening", resolve));
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    });

    afterEach(async () => {
        (server as any).closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
    });

    async function rpc(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
        return fetch(base, {
            method: "POST",
            headers: { authorization: "Bearer valid", "content-type": "application/json", accept: "application/json, text/event-stream", ...headers },
            body: typeof body === "string" ? body : JSON.stringify(body),
        });
    }

    async function responseBody(response: Response): Promise<any> {
        const text = await response.text();
        if ((response.headers.get("content-type") || "").includes("application/json")) return JSON.parse(text);
        const frames = text.split(/\r?\n/).filter(line => line.startsWith("data:"));
        if (!frames.length) throw new Error(`No MCP data frame: ${text}`);
        return JSON.parse(frames[frames.length - 1].slice(5).trim());
    }

    it("handles initialize, ping, tools/list and SSE without an application body parser", async () => {
        const initialized = await rpc(initialize);
        expect(initialized.status).toBe(200);
        expect(initialized.headers.get("content-type")).toContain("text/event-stream");
        await initialized.text();
        expect((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
        expect((await rpc({ jsonrpc: "2.0", id: 2, method: "ping" })).status).toBe(200);
        const tools = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} });
        expect(tools.headers.get("content-type")).toContain("text/event-stream");
        const body = await responseBody(tools);
        expect(body.result.tools).toHaveLength(4);
    });

    it("returns SDK parse and size errors instead of Nest parser errors", async () => {
        const malformed = await rpc('{"jsonrpc":"2.0",');
        expect(malformed.status).toBe(400);
        expect((await malformed.json()).error.code).toBe(-32700);
        const large = await fetch(base, {
            method: "POST", headers: { authorization: "Bearer valid", "content-type": "application/json", accept: "application/json, text/event-stream" },
            body: JSON.stringify({ padding: "x".repeat(4 * 1024 * 1024 + 128) }),
        });
        expect(large.status).toBe(413);
    });

    it("records requestId and invalid-token failures without inventing identity fields", async () => {
        const response = await fetch(base, { method: "POST", headers: { authorization: "Bearer invalid", "x-mcp-tool": "cms_get_model", "x-request-id": "req-401" } });
        expect(response.status).toBe(401);
        await new Promise(resolve => setTimeout(resolve, 0));
        const entry = audit.log.mock.calls[0][0];
        expect(entry).toMatchObject({ tool: "cms_get_model", status: "failed", failureCode: "invalid_token", requestId: "req-401" });
        expect(entry.sub).toBeUndefined();
        expect(entry.clientId).toBeUndefined();
        expect(entry.grantId).toBeUndefined();
    });

    it("normalizes scope, input, business and unknown-tool failures", async () => {
        const scope = await rpc({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "cms_create_record", arguments: {} } });
        expect((await responseBody(scope)).error).toMatchObject({ code: -32003, data: { failureCode: "INSUFFICIENT_SCOPE", httpStatus: 403 } });
        const input = await rpc({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "cms_get_model", arguments: {} } });
        const inputBody = await responseBody(input);
        expect(inputBody.error).toMatchObject({ code: -32602, data: { failureCode: "CONTENT_INPUT_INVALID" } });
        const business = await rpc({ jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "cms_get_model", arguments: { modelKey: "articles" } } });
        const businessBody = await responseBody(business);
        expect(businessBody.result).toMatchObject({ isError: true, structuredContent: { failureCode: "CONTENT_REVISION_CONFLICT" } });
        const unknown = await rpc({ jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "cms_unknown", arguments: {} } });
        const unknownBody = await responseBody(unknown);
        expect(unknownBody.error).toMatchObject({ code: -32602, data: { failureCode: "MCP_TOOL_NOT_FOUND" } });
        expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ tool: "cms_get_model", status: "failed", failureCode: "CONTENT_REVISION_CONFLICT" }));
    });
});
