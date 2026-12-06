import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { McpController } from "./mcp.controller";
import { McpService } from "./mcp.service";
import { McpToolsRegistry } from "./mcp-tools.registry";
import { McpAuditService } from "./mcp-audit.service";
import { OAuthModule } from "../oauth/oauth.module";
import { ManagedContentModule } from "../managed-content/managed-content.module";
import { OperationLogModule } from "../../shared/modules/operation-log.module";
import { AuthModule } from "../auth/auth.module";

/**
 * MCP Server（@modelcontextprotocol/sdk 集成）。
 *
 * 提供 /mcp 端点（Streamable HTTP transport），把管理 API 包装为 MCP 工具。
 * tools/list 按 token scopes 过滤，tools/call 强制 required scope + per-model 授权。
 * 审计：每次 tools/call 记录审计日志（字段白名单 + 脱敏）。
 */
@Module({
    imports: [ConfigModule, OAuthModule, ManagedContentModule, OperationLogModule, AuthModule],
    controllers: [McpController],
    providers: [McpService, McpToolsRegistry, McpAuditService],
    exports: [McpService, McpToolsRegistry],
})
export class McpModule {}
