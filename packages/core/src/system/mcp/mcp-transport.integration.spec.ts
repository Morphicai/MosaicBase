import { OnboardingError } from "../deploy/onboarding/onboarding-flow.service";
import express, { Express } from "express";
import { createServer, Server } from "node:http";
import { once } from "node:events";
import { AddressInfo } from "node:net";
import { BadRequestException, ConflictException, ForbiddenException, HttpException } from "@nestjs/common";
import { McpService } from "./mcp.service";
import { McpToolsRegistry } from "./mcp-tools.registry";
import { BuiltInContentService } from "./built-in-content.service";
import { McpSkillService, CMS_SKILL_URI } from "./mcp-skill.service";
import { AppRegistrationService } from "../deploy/apps/app-registration.service";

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
    let currentScopes: string[];
    let currentPerms: string[];
    let site: any;
    let menu: any;
    let articleApi: any;
    let lifecycle: any;
    let setup: any;
    let serviceGovernance: any;
    let previewManifestYaml: string | undefined;

    // Reuse the loopback listener while creating a fresh Express app and domain fixture per test.
    beforeAll(async () => {
        server = createServer((request, response) => app(request, response));
        const listening = once(server, "listening");
        server.listen(0, "127.0.0.1");
        await listening;
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
    });

    afterAll(async () => {
        if (!server?.listening) return;
        (server as any).closeAllConnections();
        await new Promise<void>(resolve => server.close(() => resolve()));
    });

    beforeEach(async () => {
        currentScopes = ["platform:content:read"];
        previewManifestYaml = undefined;
        currentPerms = ["*"];
        site = { getManaged: jest.fn(async () => ({ config: {}, revision: 0 })), update: jest.fn() };
        menu = { getManaged: jest.fn(async () => ({ revision: 0, items: null, defaults: [] })), update: jest.fn() };
        articleApi = { create: jest.fn(async () => ({ id: 42, editRevision: 1, status: "draft" })), update: jest.fn() };
        const oauth = {
            issuer: "https://cms.example.com", resource: "https://cms.example.com/mcp",
            verifyAccessToken: async (token: string) => token === "valid" ? { userId: "1", credentialVersion: 0, scopes: currentScopes, grantId: "grant-1", clientId: "client-1", expiresAt: Math.floor(Date.now() / 1000) + 3600 } : null,
        };
        content = {
            managementScope: async () => ({ kind: "site", key: "site" }),
            principalOf: (user: unknown) => user,
            listModels: jest.fn(async () => []),
            listRecords: jest.fn(async () => ({ items: [] })),
            getRecord: jest.fn(async () => ({ recordKey: "first" })),
            saveRecord: jest.fn(async () => ({ recordKey: "first" })),
            getModel: jest.fn(async () => { throw new HttpException({ failureCode: "CONTENT_REVISION_CONFLICT" }, 409); }),
        };
        audit = { log: jest.fn(async () => undefined) };
        const builtIn = new BuiltInContentService(articleApi, {} as any, site, menu, { get: () => "integration-only-cursor-secret" } as any);
        const registration = new AppRegistrationService({} as any, {} as any, {} as any, {} as any, {} as any);
        lifecycle = { execute: jest.fn(async (name: string) => {
            if (!currentPerms.includes("*") && !currentPerms.some(permission => permission.startsWith("platform:deploy:")))
                throw new ForbiddenException({ code: "DEPLOYMENT_ACCESS_DENIED", message: "DEPLOYMENT_ACCESS_DENIED" });
            if (name === "deploy_preview_application" && previewManifestYaml !== undefined)
                registration.parseAndValidate(previewManifestYaml);
            return [];
        }) };
        setup = { execute: jest.fn(async () => { throw new OnboardingError("SETUP_RESOURCE_NOT_FOUND"); }) };
        serviceGovernance = { execute: jest.fn(async () => { throw new ConflictException("PORTAL_PATH_CONFLICT: /dup"); }) };
        const service = new McpService(new McpToolsRegistry(), audit, oauth as any, content, builtIn, new McpSkillService(), { validateUser: async () => ({ id: "1", credentialVersion: 0, perms: currentPerms }) } as any, lifecycle, setup, {} as any, serviceGovernance);
        app = express();
        app.use("/mcp", service.bearerMiddleware());
        app.all("/mcp", (req, res) => void service.handleRequest(req, res));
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
        expect(body.result.tools).toHaveLength(5);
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

    it("enforces deployment token, scope and latest business permission boundaries", async () => {
        for (const authorization of [undefined, "Bearer invalid", "Bearer revoked"]) {
            const response = await fetch(base, { method: "POST", headers: {
                ...(authorization ? { authorization } : {}), "content-type": "application/json", accept: "application/json, text/event-stream",
                "x-mcp-tool": "deploy_list_targets",
            }, body: JSON.stringify({ jsonrpc: "2.0", id: 30, method: "tools/call", params: { name: "deploy_list_targets", arguments: {} } }) });
            expect(response.status).toBe(401);
        }
        expect(lifecycle.execute).not.toHaveBeenCalled();

        currentScopes = ["platform:content:read"];
        const missingScope = await rpc({ jsonrpc: "2.0", id: 31, method: "tools/call", params: { name: "deploy_list_targets", arguments: {} } });
        expect(await responseBody(missingScope)).toMatchObject({ error: { data: { failureCode: "INSUFFICIENT_SCOPE", httpStatus: 403 } } });
        expect(lifecycle.execute).not.toHaveBeenCalled();

        currentScopes = ["platform:deploy:read"];
        currentPerms = [];
        const denied = await rpc({ jsonrpc: "2.0", id: 32, method: "tools/call", params: { name: "deploy_list_targets", arguments: {} } });
        expect(await responseBody(denied)).toMatchObject({ error: { data: { failureCode: "DEPLOYMENT_ACCESS_DENIED", httpStatus: 403 } } });
        expect(lifecycle.execute).toHaveBeenCalledTimes(1);

        currentPerms = ["platform:deploy:read"];
        const invalidInput = await rpc({ jsonrpc: "2.0", id: 35, method: "tools/call", params: { name: "deploy_get_deployment", arguments: {} } });
        expect((await responseBody(invalidInput)).error.data).toMatchObject({ failureCode: "DEPLOYMENT_INPUT_INVALID", httpStatus: 400 });
        expect(lifecycle.execute).toHaveBeenCalledTimes(1);
        const allowed = await rpc({ jsonrpc: "2.0", id: 33, method: "tools/call", params: { name: "deploy_list_targets", arguments: {} } });
        expect((await responseBody(allowed)).result.isError).toBeUndefined();
        currentPerms = [];
        const revokedPermission = await rpc({ jsonrpc: "2.0", id: 34, method: "tools/call", params: { name: "deploy_list_targets", arguments: {} } });
        expect((await responseBody(revokedPermission)).error.data.failureCode).toBe("DEPLOYMENT_ACCESS_DENIED");
        expect(lifecycle.execute).toHaveBeenCalledTimes(3);

        currentPerms = ["platform:deploy:write"];
        currentScopes = ["platform:deploy:write"];
        for (const [id, name] of [[35, "deploy_delete_application"], [36, "coolify_proxy"]] as const) {
            const unknown = await rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: {} } });
            expect((await responseBody(unknown)).error.data.failureCode).toBe("MCP_TOOL_NOT_FOUND");
        }
        expect(lifecycle.execute).toHaveBeenCalledTimes(3);
    });

    it("isolates OAuth approval from deploy write and reports conflicts without a second mutation", async () => {
        const release = { appId: "1", envName: "prod", targetId: "2", deploymentId: "3" };
        const args = { ...release, expectedManifestDigest: "a".repeat(64) };
        const approve = (id: number) => rpc({ jsonrpc: "2.0", id, method: "tools/call",
            params: { name: "deploy_approve_integration", arguments: args } }).then(responseBody);
        currentScopes = ["platform:deploy:write"];
        currentPerms = ["*"];
        expect(await approve(401)).toMatchObject({ error: { data: { failureCode: "INSUFFICIENT_SCOPE" } } });
        expect(lifecycle.execute).not.toHaveBeenCalled();
        currentScopes = ["platform:deploy:approve"];
        const tools = await rpc({ jsonrpc: "2.0", id: 402, method: "tools/list" }).then(responseBody);
        expect(tools.result.tools.map((tool: any) => tool.name)).toEqual(["deploy_approve_integration", "deploy_approve_application"]);
        lifecycle.execute.mockResolvedValueOnce({ ...release, state: "approved" });
        expect(JSON.parse((await approve(403)).result.content[0].text)).toMatchObject({ ...release, state: "approved" });
        lifecycle.execute.mockRejectedValueOnce(new ConflictException("STALE_DEPLOYMENT_APPROVAL"));
        expect(await approve(404)).toMatchObject({ result: { isError: true, structuredContent: { failureCode: "STALE_DEPLOYMENT_APPROVAL", httpStatus: 409 } } });
    });

    it("preserves missing-secret and GitHub revocation as business failures without changing CMS 403 handling", async () => {
        currentScopes = ["platform:deploy:write"];
        currentPerms = ["platform:deploy:write"];
        lifecycle.execute.mockRejectedValueOnce(new BadRequestException("SECRET_VALUE_MISSING:DATABASE_URL"));
        const missing = await rpc({ jsonrpc: "2.0", id: 40, method: "tools/call", params: { name: "deploy_trigger_deployment", arguments: {
            appId: "1", envName: "prod", targetId: "2", commandId: "123e4567-e89b-42d3-a456-426614174001", manifestDigest: "a".repeat(64),
        } } });
        const missingBody = await responseBody(missing);
        expect(missingBody.result).toMatchObject({ isError: true, structuredContent: {
            failureCode: "SECRET_VALUE_MISSING", httpStatus: 400, details: { envKey: "DATABASE_URL" },
        } });
        expect(missingBody.result.content[0].text).toBe("SECRET_VALUE_MISSING");

        lifecycle.execute.mockRejectedValueOnce(new ForbiddenException("GITHUB_APP_REVOKED"));
        const revoked = await rpc({ jsonrpc: "2.0", id: 41, method: "tools/call", params: { name: "deploy_preview_application", arguments: {
            repositoryId: "123e4567-e89b-42d3-a456-426614174000", branch: "main",
        } } });
        expect((await responseBody(revoked)).result).toMatchObject({ isError: true, structuredContent: {
            failureCode: "GITHUB_APP_REVOKED", httpStatus: 403,
        } });
        expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ tool: "deploy_preview_application", failureCode: "GITHUB_APP_REVOKED" }));

        currentScopes = ["platform:site:read"];
        site.getManaged.mockRejectedValueOnce(new ForbiddenException("GITHUB_APP_REVOKED"));
        const cmsDenied = await rpc({ jsonrpc: "2.0", id: 42, method: "tools/call", params: { name: "cms_get_record", arguments: {
            modelKey: "builtin.site.config", recordKey: "_singleton",
        } } });
        expect((await responseBody(cmsDenied)).error.data.failureCode).toBe("CONTENT_ACCESS_DENIED");
    });

    it("replaces untrusted manifest mapping keys with safe issue parents across transport and audit", async () => {
        currentScopes = ["platform:deploy:write"];
        currentPerms = ["platform:deploy:write"];
        const secret = "illegal-secret-canary!";
        const valid = `name: sample\ndomains: { prod: sample.example.com }\nservices:\n  - key: web\n    source: { type: git, url: https://git.example.com/sample.git }\n    build: { pack: dockerfile }\nenv: {}\n`;
        const cases = [
            { yaml: `${valid}"${secret}": true\n`, field: "(root)" },
            { yaml: valid.replace("env: {}", `env:\n  "${secret}": { kind: secret }`), field: "env" },
            { yaml: valid.replace("prod: sample.example.com", `"${secret}": sample.example.com`), field: "domains" },
        ];
        for (const [index, item] of cases.entries()) {
            previewManifestYaml = item.yaml;
            const response = await rpc({ jsonrpc: "2.0", id: 50 + index, method: "tools/call", params: { name: "deploy_preview_application", arguments: {
                repositoryId: "123e4567-e89b-42d3-a456-426614174000", branch: "main",
            } } });
            const body = await responseBody(response);
            expect(body.result).toMatchObject({ isError: true, structuredContent: {
                failureCode: "MANIFEST_INVALID", details: { issues: [{ field: item.field, code: "INVALID_MANIFEST_FIELD" }] },
            } });
            expect(JSON.stringify(body)).not.toContain(secret);
        }
        expect(JSON.stringify(audit.log.mock.calls)).not.toContain(secret);
    });

    it("exposes a versioned read-only Skill and scoped Agent guidance", async () => {
        const listed = await rpc({ jsonrpc: "2.0", id: 8, method: "resources/list", params: {} });
        const listedBody = await responseBody(listed);
        expect(listedBody.result.resources).toHaveLength(1);
        expect(listedBody.result.resources[0]).toMatchObject({ uri: CMS_SKILL_URI, mimeType: "text/markdown" });
        const revision = listedBody.result.resources[0]._meta.revision;
        expect(revision).toMatch(/^[a-f0-9]{64}$/);
        const read = await rpc({ jsonrpc: "2.0", id: 9, method: "resources/read", params: { uri: CMS_SKILL_URI } });
        const readBody = await responseBody(read);
        expect(readBody.result.contents[0]).toMatchObject({ uri: CMS_SKILL_URI, mimeType: "text/markdown", _meta: { revision } });
        expect(readBody.result.contents[0].text).toContain("# Mosaic CMS 管理");
        const unknown = await rpc({ jsonrpc: "2.0", id: 10, method: "resources/read", params: { uri: "mosaic://skills/unknown" } });
        expect((await responseBody(unknown)).error.data.failureCode).toBe("MCP_RESOURCE_NOT_FOUND");
        const guidance = await rpc({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "cms_get_guidance", arguments: {} } });
        const guidanceBody = await responseBody(guidance);
        const result = JSON.parse(guidanceBody.result.content[0].text);
        expect(result.skill).toMatchObject({ uri: CMS_SKILL_URI, revision });
        expect(result.workflows.map((item: any) => item.name)).toEqual(["自定义模型与内置博客"]);
        expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ tool: "cms_get_guidance", modelKey: "agent-guidance", status: "success" }));
    });

    it("enforces provider scopes and current document permission on generic site reads", async () => {
        const denied = await rpc({ jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "cms_get_record", arguments: { modelKey: "builtin.site.config", recordKey: "_singleton" } } });
        expect((await responseBody(denied)).error.data.failureCode).toBe("INSUFFICIENT_SCOPE");
        expect(site.getManaged).not.toHaveBeenCalled();

        currentScopes = ["platform:site:read"];
        const models = await rpc({ jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "cms_list_models", arguments: {} } });
        const modelsBody = await responseBody(models);
        const descriptors = JSON.parse(modelsBody.result.content[0].text);
        expect(descriptors.map((item: any) => item.modelKey)).toEqual(["builtin.site.config", "builtin.site.navigation"]);
        expect(content.listModels).not.toHaveBeenCalled();

        const allowed = await rpc({ jsonrpc: "2.0", id: 15, method: "tools/call", params: { name: "cms_get_record", arguments: { modelKey: "builtin.site.config", recordKey: "_singleton" } } });
        expect((await responseBody(allowed)).result.isError).toBeUndefined();
        const successAudit = audit.log.mock.calls.map((entry: any) => entry[0]).find((entry: any) => entry.tool === "cms_get_record" && entry.status === "success");
        expect(successAudit).toMatchObject({ modelKey: "builtin.site.config", recordKey: "_singleton" });
        expect(successAudit).not.toHaveProperty("input");
        expect(successAudit).not.toHaveProperty("result");
        site.getManaged.mockClear();

        currentPerms = [];
        const forbidden = await rpc({ jsonrpc: "2.0", id: 14, method: "tools/call", params: { name: "cms_get_record", arguments: { modelKey: "builtin.site.config", recordKey: "_singleton" } } });
        expect((await responseBody(forbidden)).error.data.failureCode).toBe("CONTENT_ACCESS_DENIED");
        expect(site.getManaged).not.toHaveBeenCalled();
        expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
            tool: "cms_get_record", modelKey: "builtin.site.config", recordKey: "_singleton", status: "failed", failureCode: "CONTENT_ACCESS_DENIED",
        }));
    });

    it("requires site write scope and live document write permission to change navigation", async () => {
        const revision = 1;
        const items = [{ href: "/marketing", label: "Mosaic Base" }];
        const arguments_ = {
            modelKey: "builtin.site.navigation", recordKey: "_singleton",
            input: { expectedRevision: 0, items },
        };
        const update = async () => responseBody(await rpc({
            jsonrpc: "2.0", id: 61, method: "tools/call",
            params: { name: "cms_update_record", arguments: arguments_ },
        }));

        currentScopes = ["platform:content:write"];
        expect((await update()).error.data.failureCode).toBe("INSUFFICIENT_SCOPE");
        currentScopes = ["platform:site:write"];
        currentPerms = ["platform:document:read"];
        expect((await update()).error.data.failureCode).toBe("CONTENT_ACCESS_DENIED");
        expect(menu.update).not.toHaveBeenCalled();

        currentPerms = ["platform:document:write"];
        menu.update.mockResolvedValueOnce({ revision, items }).mockRejectedValueOnce(new ConflictException("SITE_MENU_CHANGED"));
        const success = await update();
        expect(JSON.parse(success.result.content[0].text)).toEqual({ recordKey: "_singleton", revision, native: { revision, items } });
        expect(menu.update).toHaveBeenCalledWith(arguments_.input);
        expect((await update()).result.structuredContent.failureCode).toBe("SITE_MENU_CHANGED");
    });

    it("refuses managed custom reads and writes for site-only tokens before service dispatch", async () => {
        currentScopes = ["platform:site:read"];
        for (const [id, name, args] of [
            [20, "cms_get_model", { modelKey: "articles" }],
            [21, "cms_list_records", { modelKey: "articles" }],
            [22, "cms_get_record", { modelKey: "articles", recordKey: "first" }],
        ] as const) {
            const response = await rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
            expect((await responseBody(response)).error.data.failureCode).toBe("INSUFFICIENT_SCOPE");
        }
        currentScopes = ["platform:site:write"];
        for (const [id, name, args] of [
            [23, "cms_create_record", { modelKey: "articles", recordKey: "first", values: { shared: {}, localized: {} }, expectedDefinitionRevision: 1 }],
            [24, "cms_update_record", { modelKey: "articles", recordKey: "first", values: { shared: {}, localized: {} }, expectedRevision: 1, expectedDefinitionRevision: 1 }],
        ] as const) {
            const response = await rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
            expect((await responseBody(response)).error.data.failureCode).toBe("INSUFFICIENT_SCOPE");
        }
        expect(content.getModel).not.toHaveBeenCalled();
        expect(content.listRecords).not.toHaveBeenCalled();
        expect(content.getRecord).not.toHaveBeenCalled();
        expect(content.saveRecord).not.toHaveBeenCalled();
    });

    it("audits the generated built-in article ID without retaining content", async () => {
        currentScopes = ["platform:content:write"];
        const created = await rpc({ jsonrpc: "2.0", id: 32, method: "tools/call", params: { name: "cms_create_record", arguments: {
            modelKey: "builtin.blog.article", input: { commandId: "8d7291bf-b32f-4037-9661-e0f16e73e6de", title: "Draft", content: "<p>private body</p>", categoryId: 1, language: "zh-CN" },
        } } });
        expect((await responseBody(created)).result.isError).toBeUndefined();
        expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({
            tool: "cms_create_record", modelKey: "builtin.blog.article", recordKey: "42", status: "success",
        }));
        const entry = audit.log.mock.calls.map((call: any) => call[0]).find((call: any) => call.tool === "cms_create_record");
        expect(entry).not.toHaveProperty("input");
        expect(entry).not.toHaveProperty("result");
        expect(entry).not.toHaveProperty("content");
    });

    it("preserves real article and site revision failures as business results", async () => {
        currentScopes = ["platform:content:write"];
        articleApi.update.mockRejectedValue(new ConflictException({ code: "CONTENT_REVISION_CONFLICT", message: "CONTENT_REVISION_CONFLICT" }));
        const article = await rpc({ jsonrpc: "2.0", id: 30, method: "tools/call", params: { name: "cms_update_record", arguments: {
            modelKey: "builtin.blog.article", recordKey: "1", input: { commandId: "0b0c6cf2-5f62-4d4b-a30d-6c4f26ee16d1", expectedRevision: 1 },
        } } });
        expect((await responseBody(article)).result).toMatchObject({ isError: true, structuredContent: { failureCode: "CONTENT_REVISION_CONFLICT" } });

        currentScopes = ["platform:site:write"];
        site.update.mockRejectedValue(new ConflictException("SITE_REVISION_CONFLICT"));
        const siteResponse = await rpc({ jsonrpc: "2.0", id: 31, method: "tools/call", params: { name: "cms_update_record", arguments: {
            modelKey: "builtin.site.config", recordKey: "_singleton", input: { config: {}, expectedRevision: 1 },
        } } });
        expect((await responseBody(siteResponse)).result).toMatchObject({ isError: true, structuredContent: { failureCode: "SITE_REVISION_CONFLICT" } });
    });
    it("dispatches the setup domain with isolated scopes and normalizes setup errors without exposing inputs", async () => {
        const protectedCall = { jsonrpc: "2.0", id: 71, method: "tools/call", params: { name: "deploy_start_setup", arguments: {} } };
        for (const authorization of [undefined, "Bearer revoked"]) {
            const denied = await fetch(base, { method: "POST", headers: {
                ...(authorization ? { authorization } : {}), "content-type": "application/json",
                accept: "application/json, text/event-stream", "x-mcp-tool": "deploy_start_setup", "x-request-id": "setup-auth-required",
            }, body: JSON.stringify(protectedCall) });
            expect(denied.status).toBe(401);
        }
        expect(setup.execute).not.toHaveBeenCalled();
        expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ tool: "deploy_start_setup", requestId: "setup-auth-required", failureCode: "invalid_token" }));
        const invoke = (name: string, args: Record<string, unknown> = {}) =>
            rpc({ jsonrpc: "2.0", id: 72, method: "tools/call", params: { name, arguments: args } }).then(responseBody);
        const listed = () => rpc({ jsonrpc: "2.0", id: 73, method: "tools/list", params: {} }).then(responseBody);
        const bind = { commandId: "123e4567-e89b-42d3-a456-426614174001",
            connectionId: "123e4567-e89b-42d3-a456-426614174000", remoteId: "42", expectedNamespaceId: "7" };
        currentScopes = ["platform:deploy:write"];
        const writeTools = (await listed()).result.tools.map((tool: any) => tool.name);
        expect(writeTools).toContain("deploy_bind_repository");
        expect(writeTools).not.toContain("deploy_start_setup");
        expect((await invoke("deploy_bind_repository", bind)).result.structuredContent).toMatchObject({ failureCode: "SETUP_RESOURCE_NOT_FOUND" });
        expect((await invoke("deploy_advance_setup", {})).error.data.failureCode).toBe("INSUFFICIENT_SCOPE");
        currentScopes = ["platform:deploy:bootstrap"];
        const setupTools = (await listed()).result.tools.map((tool: any) => tool.name);
        expect(setupTools).toHaveLength(11);
        for (const name of ["deploy_register_application", "deploy_trigger_deployment", "deploy_list_deployments",
            "deploy_start_application", "deploy_stop_application", "deploy_restart_application"])
            expect((await invoke(name)).error.data.failureCode).toBe("INSUFFICIENT_SCOPE");
        const rejected = await invoke("deploy_get_setup", { flowId: bind.connectionId, commandId: bind.commandId, token: "setup-canary" });
        expect(rejected.error.data.failureCode).toBe("SETUP_INPUT_INVALID");
        expect(JSON.stringify(rejected)).not.toContain("setup-canary");
        expect(JSON.stringify(audit.log.mock.calls)).not.toContain("setup-canary");
        expect(setup.execute).toHaveBeenCalledTimes(1);
        expect(lifecycle.execute).not.toHaveBeenCalled();
    });

    it("accepts closed Target actions over MCP and rejects adoption inputs before dispatch", async () => {
        currentScopes = ["platform:deploy:bootstrap"];
        setup.execute.mockImplementation(async (_name: string, args: { action: string }) => ({
            state: args.action === "enable" ? "READY" : "SCOPE_CONFIGURED",
            targetId: args.action === "configure" ? null : "7",
        }));
        const send = (args: Record<string, unknown>) => rpc({ jsonrpc: "2.0", id: 89, method: "tools/call",
            params: { name: "deploy_advance_setup", arguments: args } }).then(responseBody);
        const flowId = "123e4567-e89b-42d3-a456-426614174001";
        const commandId = "123e4567-e89b-42d3-a456-426614174002";
        for (const [index, action] of ["configure", "finalize", "probe", "enable"].entries()) {
            const response = await send({ flowId, commandId, expectedRevision: index, action });
            expect(JSON.parse(response.result.content[0].text).state).toBe(action === "enable" ? "READY" : "SCOPE_CONFIGURED");
        }
        for (const input of [{ targetId: "7" }, { token: "fixture-credential-canary" }]) {
            const response = await send({ flowId, commandId, expectedRevision: 4, action: "enable", input });
            expect(response.error.data.failureCode).toBe("SETUP_INPUT_INVALID");
            expect(JSON.stringify(response)).not.toContain("fixture-credential-canary");
        }
        expect(setup.execute).toHaveBeenCalledTimes(4);
        expect(lifecycle.execute).not.toHaveBeenCalled();
    });


    it("preserves setup rate, command recovery, and live bind denial across MCP requests", async () => {
        currentScopes = ["platform:deploy:write"];
        currentPerms = ["platform:deploy:write"];
        let operator = true;
        let release!: () => void;
        let entered!: () => void;
        const running = new Promise<void>(resolve => { entered = resolve; });
        const finish = new Promise<void>(resolve => { release = resolve; });
        let commits = 0;
        let pending = false;
        const commandId = "123e4567-e89b-42d3-a456-426614174011";
        const limitedCommandId = "123e4567-e89b-42d3-a456-426614174013";
        const connectionId = "123e4567-e89b-42d3-a456-426614174010";
        setup.execute.mockImplementation(async (name: string, args: Record<string, unknown>) => {
            expect(name).toBe("deploy_bind_repository");
            if (!currentPerms.length) throw new OnboardingError("SETUP_ACCESS_DENIED");
            if (!operator || args.expectedNamespaceId !== "7") throw new OnboardingError("SETUP_RESOURCE_NOT_FOUND");
            if (args.commandId !== commandId) throw new OnboardingError("SETUP_RATE_LIMITED", { retryable: true, retryAfter: 700 });
            if (!commits) {
                if (pending) throw new OnboardingError("SETUP_COMMAND_IN_PROGRESS");
                pending = true;
                entered();
                await finish;
                commits++;
            }
            return { state: "created", connectionId, repositoryId: "123e4567-e89b-42d3-a456-426614174012" };
        });
        const call = (name: string, args: Record<string, unknown>, requestId: string) =>
            rpc({ jsonrpc: "2.0", id: requestId, method: "tools/call", params: { name, arguments: args } }, { "x-request-id": requestId }).then(responseBody);
        const input = { commandId, connectionId, expectedNamespaceId: "7", remoteId: "42" };
        const original = call("deploy_bind_repository", input, "bind-submit");
        try {
            await Promise.race([running, original.then(() => { throw new Error("bind ended before dispatch"); })]);
            expect((await call("deploy_bind_repository", input, "bind-pending")).result.structuredContent).toMatchObject({
                failureCode: "SETUP_COMMAND_IN_PROGRESS", details: { requestId: "bind-pending", retryable: false },
            });
        } finally { release(); }
        const originalBody = await original;
        expect((await call("deploy_bind_repository", input, "bind-recover")).result.content).toEqual(originalBody.result.content);
        expect(commits).toBe(1);
        expect((await call("deploy_bind_repository", { ...input, commandId: limitedCommandId }, "bind-limited"))
            .result.structuredContent).toMatchObject({ failureCode: "SETUP_RATE_LIMITED", httpStatus: 429,
            details: { retryAfter: 300, retryable: true, requestId: "bind-limited" } });
        expect((await call("deploy_bind_repository", { ...input, expectedNamespaceId: "8" }, "bind-namespace"))
            .result.structuredContent.failureCode).toBe("SETUP_RESOURCE_NOT_FOUND");
        operator = false;
        expect((await call("deploy_bind_repository", input, "bind-revoked")).result.structuredContent.failureCode).toBe("SETUP_RESOURCE_NOT_FOUND");
        currentPerms = [];
        expect((await call("deploy_bind_repository", input, "bind-permission")).error.data).toMatchObject({
            failureCode: "SETUP_ACCESS_DENIED", details: { requestId: "bind-permission", retryable: false },
        });
        for (const name of ["deploy_delete_target", "deploy_coolify_proxy", "deploy_create_repository", "deploy_push", "deploy_create_pull_request",
            "deploy_rotate_credential", "deploy_read_secret", "deploy_reject_application"])
            expect((await call(name, {}, "unknown-tool")).error.data.failureCode).toBe("MCP_TOOL_NOT_FOUND");
        expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ commandId: limitedCommandId, requestId: "bind-limited", failureCode: "SETUP_RATE_LIMITED" }));
        expect(lifecycle.execute).not.toHaveBeenCalled();
    });

    it("filters service governance tools by scope and normalizes domain conflicts over HTTP", async () => {
        currentScopes = ["platform:service:read"];
        const readTools = (await responseBody(await rpc({ jsonrpc: "2.0", id: 80, method: "tools/list", params: {} }))).result.tools.map((tool: any) => tool.name);
        expect(readTools).toEqual(["service_list", "service_list_applications", "service_get_application", "portal_domain_list", "portal_domain_history"]);
        const denied = await responseBody(await rpc({ jsonrpc: "2.0", id: 81, method: "tools/call", params: { name: "portal_domain_disable", arguments: { origin: "https://sub.example.test", expectedVersion: 1 } } }));
        expect(denied.error.data.failureCode).toBe("INSUFFICIENT_SCOPE");

        currentScopes = ["platform:service:write"];
        const conflict = await responseBody(await rpc({ jsonrpc: "2.0", id: 82, method: "tools/call", params: { name: "portal_domain_publish", arguments: { expectedVersion: 1, configuration: { origin: "https://sub.example.test", defaultApp: null } } } }));
        expect(conflict.result.isError).toBe(true);
        expect(conflict.result.structuredContent).toMatchObject({ failureCode: "PORTAL_PATH_CONFLICT", httpStatus: 409 });
        expect(serviceGovernance.execute).toHaveBeenCalledTimes(1);
    });

});
