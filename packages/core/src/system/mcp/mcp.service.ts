import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { McpToolsRegistry, McpTool } from "./mcp-tools.registry";
import { McpAuditService } from "./mcp-audit.service";
import { OAuthService } from "../oauth/oauth.service";
import { ManagedContentService } from "../managed-content/managed-content.service";
import { AuthService } from "../auth/auth.service";

/**
 * MCP Server 主服务。
 *
 * tools/list：按 token scopes 过滤工具。
 * tools/call：强制 required scope → 从 sub 加载用户权限 → 公共服务方法 → per-model 授权。
 * 审计：每次 tools/call 记录审计日志（字段白名单 + 脱敏）。
 */
@Injectable()
export class McpService {
    constructor(
        private readonly tools: McpToolsRegistry,
        private readonly audit: McpAuditService,
        private readonly oauth: OAuthService,
        private readonly content: ManagedContentService,
        private readonly auth: AuthService,
    ) {}

    /** tools/list：按 token scopes 过滤工具。 */
    async listTools(accessToken: string): Promise<McpTool[]> {
        const payload = await this.oauth.verifyAccessToken(accessToken);
        if (!payload) throw new Error("invalid_token");
        return this.tools.filterByScopes(payload.scopes);
    }

    /** tools/call：强制 required scope → 从 sub 加载用户权限 → 公共服务方法 → per-model 授权。 */
    async callTool(accessToken: string, name: string, params: Record<string, unknown>): Promise<unknown> {
        const startTime = Date.now();
        let status: "success" | "failure" = "success";
        let failureCode: string | undefined;

        try {
            // 1. 校验 access_token（类型 + audience + grant + credentialVersion）
            const payload = await this.oauth.verifyAccessToken(accessToken);
            if (!payload) throw new Error("invalid_token");

            // 2. 校验 required scope（consent 边界）
            const tool = this.tools.findByName(name);
            if (!tool) throw new Error("tool_not_found");
            if (!payload.scopes.includes(tool.requiredScope)) {
                failureCode = "insufficient_scope";
                throw new Error("insufficient_scope");
            }

            // 3. 从 sub 加载当前用户权限（isCurrentCredential 校验）
            const user = await this.loadUser(payload.userId, payload.credentialVersion);
            if (!user) throw new Error("invalid_token");

            // 4. 调用公共服务方法（per-model 授权自动执行）
            const result = await this.executeTool(name, params, user);

            return result;
        } catch (error) {
            status = "failure";
            failureCode = (error as Error).message;
            throw error;
        } finally {
            // 审计（字段白名单 + 脱敏）
            await this.audit.log({
                tool: name,
                status,
                failureCode,
                duration: Date.now() - startTime,
            });
        }
    }

    /** 执行工具（调用公共服务方法）。 */
    private async executeTool(name: string, params: Record<string, unknown>, user: any): Promise<unknown> {
        const scope = await this.content.managementScope("site");
        const principal = this.content.principalOf(user);
        const { modelKey = "", recordKey, ...input } = params;
        const key = modelKey as string;

        switch (name) {
            case "cms_list_models":
                return this.content.listModels(principal, scope);
            case "cms_get_model":
                return this.content.getModel(principal, scope, key);
            case "cms_create_model":
                return this.content.createModel(principal, scope, params);
            case "cms_replace_candidate":
                return this.content.replaceCandidate(principal, scope, key, input);
            case "cms_activate_model":
                return this.content.activateModel(principal, scope, key, input);
            case "cms_deactivate_model":
                return this.content.deactivateModel(principal, scope, key);
            case "cms_list_records":
                return this.content.listRecords(principal, scope, key, input);
            case "cms_get_record":
                return this.content.getRecord(principal, scope, key, recordKey as string, params.locale as string | undefined);
            case "cms_create_record":
            case "cms_update_record":
                return this.content.saveRecord(principal, scope, key, recordKey as string, input);
            case "cms_delete_record":
                return this.content.archiveRecord(principal, scope, key, recordKey as string, input);
            case "cms_set_record_visibility":
                return this.content.setRecordVisibility(principal, scope, key, recordKey as string, input);
            default:
                throw new Error("tool_not_found");
        }
    }

    /** 加载当前用户、角色和权限（每次调用实时读取，不复用授权时快照）。 */
    private async loadUser(userId: string, credentialVersion: number): Promise<any> {
        const user = await this.auth.validateUser({ id: userId });
        if (!user || user.credentialVersion !== credentialVersion || user.mustChangePassword) return null;
        return user;
    }
}
