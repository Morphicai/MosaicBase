import { Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import type { RequestHandler } from "express";
import type { Request, Response } from "express";
// MCP SDK 1.32.2 runtime supports CJS, but its Zod 4 declarations require TS 5.
// Keep the TS 4.5 compatibility boundary here instead of forcing a repo-wide compiler upgrade.
const { Server } = require("@modelcontextprotocol/sdk/server/index.js");
const { StreamableHTTPServerTransport } = require("@modelcontextprotocol/sdk/server/streamableHttp.js");
const { requireBearerAuth } = require("@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js");
const { InvalidTokenError } = require("@modelcontextprotocol/sdk/server/auth/errors.js");
const { CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema, McpError } = require("@modelcontextprotocol/sdk/types.js");
import { McpToolsRegistry, McpTool } from "./mcp-tools.registry";
import { McpAuditService } from "./mcp-audit.service";
import { OAuthService, OAuthAccessContext } from "../oauth/oauth.service";
import { ManagedContentService } from "../managed-content/managed-content.service";
import { AuthService } from "../auth/auth.service";
import { normalizeMcpFailure } from "./mcp-errors";
import { BuiltInContentService } from "./built-in-content.service";
import { builtInModel, unsupportedCapability } from "./content-provider.registry";
import { CMS_SKILL_URI, McpSkillService } from "./mcp-skill.service";
import { ApplicationLifecycleMcpService } from "./application-lifecycle-mcp.service";

/** SDK transport and bearer middleware own protocol concerns; this service owns CMS execution. */
@Injectable()
export class McpService {
    constructor(
        private readonly tools: McpToolsRegistry,
        private readonly audit: McpAuditService,
        private readonly oauth: OAuthService,
        private readonly content: ManagedContentService,
        private readonly builtIn: BuiltInContentService,
        private readonly skill: McpSkillService,
        private readonly auth: AuthService,
        private readonly lifecycle: ApplicationLifecycleMcpService,
    ) {}

    bearerMiddleware(): RequestHandler {
        const bearer = requireBearerAuth({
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
        return (req: Request, res: Response, next: () => void) => {
            const start = Date.now();
            const requestId = this.requestId(req, res);
            res.on("finish", () => {
                if (res.statusCode !== 401) return;
                const tool = typeof req.headers["x-mcp-tool"] === "string" ? String(req.headers["x-mcp-tool"]) : "unresolved";
                void this.audit.log({ tool, status: "failed", failureCode: "invalid_token", duration: Date.now() - start, requestId });
            });
            return bearer(req, res, next);
        };
    }

    async handleRequest(req: Request, res: Response): Promise<void> {
        const context = (req as any).auth?.extra?.oauth as OAuthAccessContext | undefined;
        if (!context) throw new Error("invalid_token");
        const server = this.createServer(context, this.requestId(req, res));
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, maxRequestBodySize: 4 * 1024 * 1024 });
        res.on("close", () => { void transport.close(); void server.close(); });
        await server.connect(transport);
        await transport.handleRequest(req, res);
    }

    async listTools(accessToken: string): Promise<McpTool[]> {
        const payload = await this.oauth.verifyAccessToken(accessToken);
        if (!payload) throw new Error("invalid_token");
        return this.tools.filterByScopes(payload.scopes);
    }

    async callTool(accessToken: string, name: string, params: Record<string, unknown>): Promise<unknown> {
        const payload = await this.oauth.verifyAccessToken(accessToken);
        if (!payload) throw new Error("invalid_token");
        return this.invokeTool(payload, name, params, randomUUID());
    }

    private createServer(context: OAuthAccessContext, requestId: string): any {
        const server = new Server({ name: "mosaic-base", version: "1.0.0" }, { capabilities: { tools: { listChanged: false }, resources: { listChanged: false } } });
        server.setRequestHandler(ListResourcesRequestSchema, async () => this.skill.listResources());
        server.setRequestHandler(ReadResourceRequestSchema, async request => {
            if (request.params.uri !== CMS_SKILL_URI) throw new McpError(-32602, "MCP resource not found", { failureCode: "MCP_RESOURCE_NOT_FOUND" });
            return this.skill.readResource(request.params.uri);
        });
        server.setRequestHandler(ListToolsRequestSchema, async () => ({
            tools: this.tools.filterByScopes(context.scopes).map(tool => ({
                name: tool.name,
                description: tool.description,
                inputSchema: tool.inputSchema,
            })),
        }));
        server.setRequestHandler(CallToolRequestSchema, async request => {
            try {
                const result = await this.invokeTool(context, request.params.name, request.params.arguments || {}, requestId);
                return { content: [{ type: "text", text: JSON.stringify(result) }] };
            } catch (error) {
                const failure = normalizeMcpFailure(error, request.params.name.startsWith("deploy_") ? "deployment" : "cms");
                if (failure.kind === "business") {
                    return {
                        isError: true,
                        content: [{ type: "text", text: failure.message }],
                        structuredContent: { failureCode: failure.failureCode, httpStatus: failure.httpStatus, ...(failure.details ? { details: failure.details } : {}) },
                    };
                }
                throw new McpError(failure.code, failure.message, {
                    failureCode: failure.failureCode,
                    httpStatus: failure.httpStatus,
                    ...(failure.details ? { details: failure.details } : {}),
                });
            }
        });
        return server;
    }

    private async invokeTool(payload: OAuthAccessContext, name: string, params: Record<string, unknown>, requestId: string): Promise<unknown> {
        const startTime = Date.now();
        let status: "success" | "failed" = "success";
        let failureCode: string | undefined;
        let result: unknown;
        let auditInput: Record<string, unknown> = {};
        try {
            const tool = this.tools.findByName(name);
            if (!tool) {
                const hasDeployScope = payload.scopes.some(scope => scope === "platform:deploy:read" || scope === "platform:deploy:write");
                if (name.startsWith("deploy_") && !hasDeployScope) throw new Error("insufficient_scope");
                throw new Error("tool_not_found");
            }
            if (!this.tools.allowsScopes(tool, payload.scopes)) throw new Error("insufficient_scope");
            this.tools.validateToolInput(tool, params);
            auditInput = params;
            const user = await this.loadUser(payload.userId, payload.credentialVersion);
            if (!user) throw new Error("invalid_token");
            result = await this.executeTool(name, params, user, payload.scopes);
            return result;
        } catch (error) {
            status = "failed";
            failureCode = normalizeMcpFailure(error, name.startsWith("deploy_") ? "deployment" : "cms").failureCode;
            throw error;
        } finally {
            await this.audit.log({
                tool: name,
                status,
                failureCode,
                duration: Date.now() - startTime,
                requestId,
                sub: payload.userId,
                clientId: payload.clientId,
                grantId: payload.grantId,
                modelKey: typeof auditInput.modelKey === "string" ? auditInput.modelKey : name === "cms_get_guidance" ? "agent-guidance" : undefined,
                recordKey: typeof auditInput.recordKey === "string" ? auditInput.recordKey : name === "cms_create_record" && typeof (result as any)?.recordKey === "string" ? (result as any).recordKey : undefined,
                repositoryId: typeof auditInput.repositoryId === "string" ? auditInput.repositoryId : undefined,
                targetId: typeof auditInput.targetId === "string" ? auditInput.targetId : undefined,
                appId: typeof (result as any)?.appId === "string" ? (result as any).appId : typeof auditInput.appId === "string" ? auditInput.appId : undefined,
                envName: typeof auditInput.envName === "string" ? auditInput.envName : undefined,
                deploymentId: typeof (result as any)?.deploymentId === "string" ? (result as any).deploymentId : undefined,
                commandId: typeof auditInput.commandId === "string" ? auditInput.commandId : undefined,
            });
        }
    }

    private requestId(req: Request, res: Response): string {
        const existing = (req as any).mosaicRequestId;
        if (existing) return existing;
        const header = req.headers["x-request-id"];
        const value = typeof header === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(header) ? header : randomUUID();
        (req as any).mosaicRequestId = value;
        res.setHeader("x-request-id", value);
        return value;
    }

    private async executeTool(name: string, params: Record<string, unknown>, user: any, scopes: string[]): Promise<unknown> {
        if (name.startsWith("deploy_")) return this.lifecycle.execute(name, params, user);
        const context = { scopes, user };
        const builtIn = builtInModel(params.modelKey);
        if (name === "cms_list_models") {
            const managed = scopes.includes("platform:content:read") ? await this.content.listModels(this.content.principalOf(user), await this.content.managementScope("site")) : [];
            return [...managed, ...this.builtIn.listModels(context)];
        }
        if (name === "cms_get_guidance") return this.skill.guidance(context.scopes);
        if (builtIn) {
            switch (name) {
                case "cms_get_model": return this.builtIn.getModel(builtIn.modelKey, context);
                case "cms_list_records": return this.builtIn.listRecords(params, context);
                case "cms_get_record": return this.builtIn.getRecord(builtIn.modelKey, String(params.recordKey), context);
                case "cms_create_record": return this.builtIn.createRecord(params, context);
                case "cms_update_record": return this.builtIn.updateRecord(params, context);
                case "cms_delete_record": return this.builtIn.deleteRecord(params, context);
                case "cms_execute_record_action": return this.builtIn.executeAction(params, context);
                default: return unsupportedCapability(builtIn.modelKey, name);
            }
        }
        if (name === "cms_execute_record_action") throw new BadRequestException("CONTENT_PROVIDER_NOT_FOUND");
        if (["cms_get_model", "cms_list_records", "cms_get_record"].includes(name) && !scopes.includes("platform:content:read")) throw new Error("insufficient_scope");
        if (["cms_create_record", "cms_update_record"].includes(name) && !scopes.includes("platform:content:write")) throw new Error("insufficient_scope");
        if (params.input !== undefined && ["cms_list_records", "cms_create_record", "cms_update_record"].includes(name)) throw new BadRequestException("CONTENT_INPUT_INVALID");

        const scope = await this.content.managementScope("site");
        const principal = this.content.principalOf(user);
        const { modelKey = "", recordKey, ...input } = params;
        const key = modelKey as string;
        switch (name) {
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
