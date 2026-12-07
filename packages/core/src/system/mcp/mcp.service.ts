import { Injectable } from "@nestjs/common";
import type { RequestHandler } from "express";
import type { Request, Response } from "express";
// MCP SDK 1.32.2 runtime supports CJS, but its Zod 4 declarations require TS 5.
// Keep the TS 4.5 compatibility boundary here instead of forcing a repo-wide compiler upgrade.
const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { requireBearerAuth } = require("@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js");
const { InvalidTokenError } = require("@modelcontextprotocol/sdk/server/auth/errors.js");
const { CallToolRequestSchema, ListToolsRequestSchema } = require("@modelcontextprotocol/sdk/types.js");
import { McpToolsRegistry, McpTool } from "./mcp-tools.registry";
import { McpAuditService } from "./mcp-audit.service";
import { OAuthService, OAuthAccessContext } from "../oauth/oauth.service";
import { ManagedContentService } from "../managed-content/managed-content.service";
import { AuthService } from "../auth/auth.service";

/** SDK transport and bearer middleware own protocol concerns; this service owns CMS execution. */
@Injectable()
export class McpService {
    constructor(
        private readonly tools: McpToolsRegistry,
        private readonly audit: McpAuditService,
        private readonly oauth: OAuthService,
        private readonly content: ManagedContentService,
        private readonly auth: AuthService,
    ) {}

    bearerMiddleware(): RequestHandler {
        return requireBearerAuth({
            verifier: {
                verifyAccessToken: async (token: string) => {
                    const payload = await this.oauth.verifyAccessToken(token);
                    if (!payload) throw new InvalidTokenError("invalid_token");
                    return {
                        token,
                        clientId: payload.clientId,
                        scopes: payload.scopes,
                        expiresAt: payload.expiresAt,
                        resource: new URL(this.oauth.resource),
                        extra: { oauth: payload },
                    };
                },
            },
            resourceMetadataUrl: `${this.oauth.issuer}/.well-known/oauth-protected-resource`,
            expectedResource: new URL(this.oauth.resource),
        });
    }

    async handleRequest(req: Request, res: Response): Promise<void> {
        const context = (req as any).auth?.extra?.oauth as OAuthAccessContext | undefined;
        if (!context) throw new Error("invalid_token");
        const server = this.createServer(context);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        res.on("close", () => { void transport.close(); void server.close(); });
        await server.connect(transport);
        await transport.handleRequest(req, res, req.body);
    }

    async listTools(accessToken: string): Promise<McpTool[]> {
        const payload = await this.oauth.verifyAccessToken(accessToken);
        if (!payload) throw new Error("invalid_token");
        return this.tools.filterByScopes(payload.scopes);
    }

    async callTool(accessToken: string, name: string, params: Record<string, unknown>): Promise<unknown> {
        const payload = await this.oauth.verifyAccessToken(accessToken);
        if (!payload) throw new Error("invalid_token");
        return this.invokeTool(payload, name, params);
    }

    private createServer(context: OAuthAccessContext): any {
        const server = new Server({ name: "mosaic-base", version: "1.0.0" }, { capabilities: { tools: { listChanged: false } } });
        server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: this.tools.filterByScopes(context.scopes).map(tool => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
            })),
        }));
        server.setRequestHandler(CallToolRequestSchema, async request => {
            const result = await this.invokeTool(context, request.params.name, request.params.arguments || {});
            return { content: [{ type: "text", text: JSON.stringify(result) }] };
        });
        return server;
    }

    private async invokeTool(payload: OAuthAccessContext, name: string, params: Record<string, unknown>): Promise<unknown> {
        const startTime = Date.now();
        let status: "success" | "failure" = "success";
        let failureCode: string | undefined;
        try {
            const tool = this.tools.findByName(name);
            if (!tool) throw new Error("tool_not_found");
            if (!payload.scopes.includes(tool.requiredScope)) throw new Error("insufficient_scope");
            const user = await this.loadUser(payload.userId, payload.credentialVersion);
            if (!user) throw new Error("invalid_token");
            return await this.executeTool(name, params, user);
        } catch (error) {
            status = "failure";
            failureCode = (error as Error).message;
            throw error;
        } finally {
            await this.audit.log({
                tool: name,
                status,
                failureCode,
                duration: Date.now() - startTime,
                sub: payload.userId,
                clientId: payload.clientId,
                grantId: payload.grantId,
                modelKey: typeof params.modelKey === "string" ? params.modelKey : undefined,
                recordKey: typeof params.recordKey === "string" ? params.recordKey : undefined,
            });
        }
    }

    private async executeTool(name: string, params: Record<string, unknown>, user: any): Promise<unknown> {
        const scope = await this.content.managementScope("site");
        const principal = this.content.principalOf(user);
        const { modelKey = "", recordKey, ...input } = params;
        const key = modelKey as string;
        switch (name) {
            case "cms_list_models": return this.content.listModels(principal, scope);
            case "cms_get_model": return this.content.getModel(principal, scope, key);
            case "cms_create_model": return this.content.createModel(principal, scope, params);
            case "cms_replace_candidate": return this.content.replaceCandidate(principal, scope, key, input);
            case "cms_activate_model": return this.content.activateModel(principal, scope, key, input);
            case "cms_deactivate_model": return this.content.deactivateModel(principal, scope, key);
            case "cms_list_records": {
                const query = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
                return this.content.listRecords(principal, scope, key, query);
            }
            case "cms_get_record": return this.content.getRecord(principal, scope, key, recordKey as string, params.locale as string | undefined);
            case "cms_create_record":
            case "cms_update_record": return this.content.saveRecord(principal, scope, key, recordKey as string, input);
            case "cms_delete_record": return this.content.archiveRecord(principal, scope, key, recordKey as string, input);
            case "cms_set_record_visibility": return this.content.setRecordVisibility(principal, scope, key, recordKey as string, input);
            default: throw new Error("tool_not_found");
        }
    }

    private async loadUser(userId: string, credentialVersion: number): Promise<any> {
        const user = await this.auth.validateUser({ id: userId });
        if (!user || user.credentialVersion !== credentialVersion || user.mustChangePassword) return null;
        return user;
    }
}
