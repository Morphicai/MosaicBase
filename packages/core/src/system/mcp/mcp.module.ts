import { AuthProviderIntegrationEntity } from "../client-auth/onboarding/auth-provider-integration.entity";
import { AuthRealmEntity } from "../client-auth/entities/auth-realm.entity";
import { AuthIdentityDomainEntity } from "../client-auth/entities/auth-identity-domain.entity";
import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ConfigModule } from "@nestjs/config";
import { McpController } from "./mcp.controller";
import { McpService } from "./mcp.service";
import { McpToolsRegistry } from "./mcp-tools.registry";
import { McpAuditService } from "./mcp-audit.service";
import { OAuthModule } from "../oauth/oauth.module";
import { ManagedContentModule } from "../managed-content/managed-content.module";
import { OperationLogModule } from "../../shared/modules/operation-log.module";
import { AuthModule } from "../auth/auth.module";
import { ArticleModule } from "../article/article.module";
import { CategoryModule } from "../category/category.module";
import { SiteModule } from "../site/site.module";
import { SiteMenuModule } from "../site/site-menu.module";
import { BuiltInContentService } from "./built-in-content.service";
import { McpSkillService } from "./mcp-skill.service";
import { DeployModule } from "../deploy/deploy.module";
import { DeploymentOnboardingMcpService } from "./deployment-onboarding-mcp.service";
import { ApplicationLifecycleMcpService } from "./application-lifecycle-mcp.service";
import { PermModule } from "../perm/perm.module";
import { RepositoryManagementMcpService } from "./repository-management-mcp.service";
import { ClientAuthModule } from "../client-auth/client-auth.module";
import { AuthSetupMcpService } from "./auth-setup-mcp.service";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { ServiceGovernanceMcpService } from "./service-governance-mcp.service";
import { RepositoryManagementCommandEntity } from "../deploy/repositories/repository-management.entity";

/**
 * MCP Server（@modelcontextprotocol/sdk 集成）。
 *
 * 提供 /mcp 端点（Streamable HTTP transport），把管理 API 包装为 MCP 工具。
 * tools/list 按 token scopes 过滤，tools/call 强制 required scope + per-model 授权。
 * 审计：每次 tools/call 记录审计日志（字段白名单 + 脱敏）。
 */
@Module({
    imports: [TypeOrmModule.forFeature([RepositoryManagementCommandEntity, AuthProviderIntegrationEntity, AuthRealmEntity, AuthIdentityDomainEntity]), ConfigModule, OAuthModule, ManagedContentModule, OperationLogModule, AuthModule, ArticleModule, CategoryModule, SiteModule, SiteMenuModule, DeployModule, PermModule, ClientAuthModule, ServiceOpsModule],
    controllers: [McpController],
    providers: [McpService, McpToolsRegistry, McpAuditService, BuiltInContentService, McpSkillService, ApplicationLifecycleMcpService, DeploymentOnboardingMcpService, RepositoryManagementMcpService, AuthSetupMcpService, ServiceGovernanceMcpService],
    exports: [McpService, McpToolsRegistry],
})
export class McpModule {}
