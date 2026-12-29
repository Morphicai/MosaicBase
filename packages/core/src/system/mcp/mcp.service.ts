import { onboardingRequest, SetupInvocation } from "../deploy/onboarding/onboarding-audit";
import { setupFailureCode } from "./mcp-errors";
import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { randomUUID } from "node:crypto";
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
import { DeploymentOnboardingMcpService } from "./deployment-onboarding-mcp.service";
import { AuthSetupMcpService } from "./auth-setup-mcp.service";
import { ServiceGovernanceMcpService } from "./service-governance-mcp.service";
import { UserType } from "../../shared/enums/user.enum";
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
        private readonly setup: DeploymentOnboardingMcpService,
        private readonly authSetup: AuthSetupMcpService,
        private readonly serviceGovernance: ServiceGovernanceMcpService,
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
                const header = req.headers["x-mcp-tool"];
                const tool = typeof header === "string" ? this.tools.findByName?.(header)?.name ?? "unresolved" : "unresolved";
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
                const failure = normalizeMcpFailure(error, this.tools.findByName(request.params.name)?.domain, requestId);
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
        const tool = this.tools.findByName(name);
        const setup: SetupInvocation | undefined = tool?.domain === "setup"
            ? { requestId, grantId: payload.grantId, metadata: {} } : undefined;
        try {
            if (!tool) {
                const hasDeployScope = payload.scopes.some(scope => scope === "platform:deploy:read" || scope === "platform:deploy:write" || scope === "platform:deploy:approve" || scope === "platform:deploy:bootstrap");
                const hasServiceScope = payload.scopes.some(scope => scope === "platform:service:read" || scope === "platform:service:write" || scope === "platform:service:admin");
                if (name.startsWith("deploy_") && !hasDeployScope) throw new Error("insufficient_scope");
                if ((name.startsWith("service_") || name.startsWith("portal_domain_")) && !hasServiceScope) throw new Error("insufficient_scope");
                throw new Error("tool_not_found");
            }
            if (!this.tools.allowsScopes(tool, payload.scopes)) throw new Error("insufficient_scope");
            this.tools.validateToolInput(tool, params);
            auditInput = params;
            if (setup) Object.assign(setup.metadata, { flowId: params.flowId, connectionId: params.connectionId,
                repositoryId: params.repositoryId, action: params.action });
            const user = await this.loadUser(payload.userId, payload.credentialVersion);
            if (!user) throw new Error("invalid_token");
            result = await this.executeTool(tool, params, user, payload.scopes, payload.clientId, setup);
            if (setup && result && typeof result === "object") {
                const value = result as Record<string, unknown>;
                if (typeof value.failureCode === "string") {
                    status = "failed";
                    failureCode = setupFailureCode(value.failureCode) ?? "MCP_INTERNAL_ERROR";
                }
                const { flowId, resourceType, providerKind, driverKey, strategy, instanceId, connectionId, catalogRevision, flowVersion, revision, state } = value;
                for (const [key, field] of Object.entries({ flowId, resourceType, providerKind, driverKey, strategy, instanceId, connectionId, catalogRevision, flowVersion, revision, toState: state }))
                    if (field != null) Object.assign(setup.metadata, { [key]: field });
            }
            return result;
        } catch (error) {
            status = "failed";
            failureCode = normalizeMcpFailure(error, tool?.domain, requestId).failureCode;
            throw error;
        } finally {
            await this.audit.log({
                tool: tool?.name ?? "unregistered",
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
                ...(setup ? { setup: setup.metadata } : {}),
                ...(tool?.domain === "auth" && {
                    auth: {
                        providerKind: typeof auditInput.providerKind === "string" ? auditInput.providerKind : undefined,
                        sourceKey: typeof auditInput.sourceKey === "string" ? auditInput.sourceKey : typeof (result as any)?.sourceKey === "string" ? (result as any).sourceKey : undefined,
                        realmKey: typeof auditInput.realmKey === "string" ? auditInput.realmKey : undefined,
                        methodKey: typeof auditInput.methodKey === "string" ? auditInput.methodKey : undefined,
                        connectionKey: auditInput.connectionKey === "username-password" ? auditInput.connectionKey : undefined,
                        action: typeof auditInput.action === "string" ? auditInput.action : undefined,
                    },
                }),
                ...(tool?.domain === "service" && {
                    service: {
                        serviceKey: typeof auditInput.key === "string" ? auditInput.key : typeof (result as any)?.key === "string" ? (result as any).key : undefined,
                        origin: typeof auditInput.origin === "string"
                            ? auditInput.origin
                            : typeof (auditInput.configuration as any)?.origin === "string" ? (auditInput.configuration as any).origin : undefined,
                        requestId: typeof auditInput.requestId === "string" ? auditInput.requestId : undefined,
                        version: typeof (result as any)?.version === "number"
                            ? (result as any).version
                            : typeof auditInput.version === "number"
                                ? auditInput.version
                                : typeof auditInput.expectedVersion === "number" ? auditInput.expectedVersion : undefined,
                        action: name,
                    },
                }),
            });
        }
    }

    private requestId(req: Request, res: Response): string {
        return onboardingRequest(req, res).requestId;
    }

    private async executeTool(tool: McpTool, params: Record<string, unknown>, user: any, scopes: string[], clientId: string, setup?: SetupInvocation): Promise<unknown> {
        const { name, domain } = tool;
        if (domain === "setup") return this.setup.execute(name, params, user, clientId, scopes, setup);
        if (domain === "deployment") return this.lifecycle.execute(name, params, user);
        if (domain === "auth") {
            if (user.type !== UserType.SUPER_ADMIN) throw new ForbiddenException("AUTH_MANAGEMENT_ACCESS_DENIED");
            return this.authSetup.execute(name, params, String(user.id), clientId);
        }
        if (domain === "service") return this.serviceGovernance.execute(name, params, user, scopes);
        if (domain !== "cms") throw new Error("tool_not_found");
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
