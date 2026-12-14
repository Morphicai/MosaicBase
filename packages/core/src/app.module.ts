import { Module, Logger } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule, TypeOrmModuleOptions } from "@nestjs/typeorm";
import { SentryModule } from "@sentry/nestjs/setup";
import * as Sentry from "@sentry/nestjs";

import { APP_GUARD, APP_FILTER, APP_INTERCEPTOR } from "@nestjs/core";

import { createDatabaseConfig } from "@mosaic-base/database-config";

import configuration from "./shared/config";
import { SentryTypeOrmLogger } from "./shared/database/sentry-typeorm-logger";

import { SharedModule } from "./shared/shared.module";
import { OperationLogModule } from "./shared/modules/operation-log.module";
import { OperationLogInterceptor } from "./shared/interceptors/operation-log.interceptor";
import { UnifiedAuthGuard } from "./shared/guards/unified-auth.guard";
import { InitializationGuard } from "./shared/guards/initialization.guard";
import { InitializationModule } from "./shared/guards/initialization.module";
import { GlobalExceptionFilter } from "./shared/filters/global-exception.filter";
import { HealthController } from "./health.controller";
import { DatabaseInitializerModule } from "./shared/database/database-initializer.module";
import { DatabaseStartupService } from "./shared/database/database-startup.service";

import { UserModule } from "./system/user/user.module";
import { AuthModule } from "./system/auth/auth.module";
import { RoleModule } from "./system/role/role.module";
import { PermModule } from "./system/perm/perm.module";
import { OssModule } from "./system/oss/oss.module";
import { DocumentModule } from "./system/document/document.module";
import { ArticleModule } from "./system/article/article.module";
import { CategoryModule } from "./system/category/category.module";
import { ArticleVersionModule } from "./system/article-version/article-version.module";
import { AiModule } from "./system/ai/ai.module";
import { FormModule } from "./system/form/form.module";
import { I18nModule } from "./system/i18n/i18n.module";
import { EnvironmentModule } from "./system/environment/environment.module";
import { CacheModule } from "./system/cache/cache.module";
import { ServiceOpsModule } from "./system/service-ops/service-ops.module";
import { FederationModule } from "./system/federation/federation.module";
import { UserProfileQueryModule } from "./system/user-profile-query/user-profile-query.module";
import { WSModule } from "./system/ws/ws.module";
import { ScheduleModule } from "./system/schedule/schedule.module";

import { ContactModule } from "./business/contact/contact.module";
import { DatabaseBackupModule } from "./system/database-backup/database-backup.module";
import { DeployWebhookModule } from "./system/deploy-webhook/deploy-webhook.module";
import { DictionaryModule } from "./system/dictionary/dictionary.module";
import { ManagedContentModule } from "./system/managed-content/managed-content.module";
import { MetadataModule } from "./system/metadata/metadata.module";
import { NotificationModule } from "./system/messaging/notification.module";
import { ShortLinkModule } from "./system/short-link/short-link.module";
import { SecretsModule } from "./system/secrets/secrets.module";
import { DeployModule } from "./system/deploy/deploy.module";
import { ClientUserModule } from "./business/client-user/client-user.module";
import { SiteMenuModule } from "./system/site/site-menu.module";
import { SiteModule } from "./system/site/site.module";
import { SetupModule } from "./system/setup/setup.module";
import { GatewayModule } from "./system/gateway/gateway.module";
import { WorkbenchModule } from "./system/workbench/workbench.module";
import { ClientAuthModule } from "./system/client-auth/client-auth.module";
import { OAuthModule } from "./system/oauth/oauth.module";
import { McpModule } from "./system/mcp/mcp.module";
import { join } from "path";
import { existsSync } from "fs";

@Module({
    controllers: [HealthController],
    imports: [
        // Sentry 错误监控
        SentryModule.forRoot(),
        // 配置模块
        // 从当前项目目录加载环境变量文件
        ConfigModule.forRoot({
            cache: true,
            load: [configuration],
            isGlobal: true,
            envFilePath: (() => {
                // In source builds `__dirname` is `<package>/src`; in a Nest
                // production build it is `<package>/dist/src`. Resolve the
                // package root in both layouts so the documented local
                // `.env.local` persists across ordinary restarts instead of
                // accidentally looking for `dist/.env.local`.
                const compiledPackageRoot = join(__dirname, "..", "..");
                const projectDir = existsSync(join(compiledPackageRoot, "package.json"))
                    ? compiledPackageRoot
                    : join(__dirname, "..");
                const nodeEnv = process.env.NODE_ENV || "development";

                // 根据 NODE_ENV 动态加载对应的环境变量文件
                //
                // ⚠️ 重要：NestJS ConfigModule 使用 dotenv 加载文件
                // dotenv 的默认行为：按顺序加载，如果变量已存在则不会覆盖
                // 因此顺序应该是：本地覆盖配置 -> 环境特定配置 -> 基础配置（优先级从高到低）
                // 这样优先级最高的文件先加载，其变量会被保留，后面的文件不会覆盖它
                //
                // 参考：https://docs.nestjs.com/techniques/configuration
                const envFiles = [
                    join(projectDir, ".env.local"), // 本地覆盖配置（优先级最高，先加载）
                    join(projectDir, `.env.${nodeEnv}`), // 环境特定配置（如 .env.development, .env.e2e）
                    join(projectDir, ".env"), // 基础配置（优先级最低，最后加载）
                ];

                return envFiles;
            })(),
        }),
        // 数据库
        TypeOrmModule.forRootAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: async (config: ConfigService) => {
                // ConfigModule 加载后，再次执行 DATABASE_* 到 DB_* 的映射
                // 确保环境变量映射正确（因为 ConfigModule 可能会重新加载环境变量）
                if (process.env.DATABASE_HOST && !process.env.DB_HOST) {
                    process.env.DB_HOST = process.env.DATABASE_HOST;
                }
                if (process.env.DATABASE_PORT && !process.env.DB_PORT) {
                    process.env.DB_PORT = process.env.DATABASE_PORT;
                }
                if (process.env.DATABASE_USERNAME && !process.env.DB_USERNAME) {
                    process.env.DB_USERNAME = process.env.DATABASE_USERNAME;
                }
                if (process.env.DATABASE_PASSWORD && !process.env.DB_PASSWORD) {
                    process.env.DB_PASSWORD = process.env.DATABASE_PASSWORD;
                }
                if (process.env.DATABASE_NAME && !process.env.DB_DATABASE) {
                    process.env.DB_DATABASE = process.env.DATABASE_NAME;
                }

                const dbConfig = config.get("db.mysql");
                const logger = new Logger("DatabaseConfig");

                // dbConfig 只在用户真的配置了 MySQL（YAML/DATABASE_HOST）时才应该
                // 覆盖工厂产出的配置——之前这里无条件展开 dbConfig，如果
                // DATABASE_PROVIDER 被设成 postgresql/sqlite（或者本次新增的
                // 零配置回退触发了 sqlite），dbConfig 里 mysql 专属的
                // host/port/username/password 会被错误地糊到非 mysql 的配置上。
                // 只有 factory 解析出的引擎确实是 mysql 时才展开 dbConfig。
                const dbFactoryConfig = createDatabaseConfig({
                    entities: [`${__dirname}/**/*.entity{.ts,.js}`],
                    // database-migration-mechanism：表结构变更从此只能经
                    // migration 完成（见 src/migrations/ 与 package.json 的
                    // migration:generate/migration:run/migration:revert 脚本）。
                    migrations: [`${__dirname}/migrations/*{.ts,.js}`],
                    logger: new SentryTypeOrmLogger(), // 使用自定义 Logger 捕获错误
                    synchronize: dbConfig?.synchronize,
                    fallbackSqlitePath: "./data/mosaic-core.sqlite",
                });
                const isMysql = dbFactoryConfig.type === "mysql";

                // 日志必须反映最终交给 TypeORM 的引擎，而不是总是打印
                // ConfigService 中保留的 MySQL 默认配置。否则 SQLite/PostgreSQL
                // 本地验收会看起来像误连 MySQL，掩盖实际的隔离边界。
                logger.log("=== 数据库连接配置 ===");
                logger.log(`Provider: ${dbFactoryConfig.type}`);
                logger.log(`NODE_ENV: ${process.env.NODE_ENV || "未设置"}`);
                if (isMysql) {
                    logger.log(
                        `连接字符串: mysql://${dbConfig?.username || "未配置"}:***@${dbConfig?.host || "未配置"}:${
                            dbConfig?.port || "未配置"
                        }/${dbConfig?.database || "未配置"}`,
                    );
                    logger.log(`Host: ${dbConfig?.host || "未配置"}`);
                    logger.log(`Port: ${dbConfig?.port || "未配置"}`);
                    logger.log(`Database: ${dbConfig?.database || "未配置"}`);
                    logger.log(`Username: ${dbConfig?.username || "未配置"}`);
                    logger.log(`Password: ${dbConfig?.password ? "***已配置***" : "未配置"}`);
                    logger.log(`Charset: ${dbConfig?.charset || dbConfig?.charser || "未配置"}`);
                    logger.log(`Connect Timeout: ${dbConfig?.connectTimeout || 60000}ms`);
                    logger.log(`Query Timeout: ${dbConfig?.timeout || 60000}ms`);
                    logger.log(`Retry Attempts: ${dbConfig?.retryAttempts || 3}`);
                    logger.log(`Retry Delay: ${dbConfig?.retryDelay || 3000}ms`);
                } else {
                    logger.log(`Database: ${String(dbFactoryConfig.database || "未配置")}`);
                    logger.log(`Synchronize: ${dbFactoryConfig.synchronize === true}`);
                }
                logger.log("====================");

                return {
                    ...dbFactoryConfig,
                    ...(isMysql ? dbConfig : {}),
                } as TypeOrmModuleOptions;
            },
        }),

        // 数据库初始化模块
        DatabaseInitializerModule,

        // 初始化守卫模块（必须在其他模块之前导入）
        InitializationModule,

        // 共享模块
        SharedModule,

        // 系统基础模块
        OperationLogModule,
        UserModule,
        AuthModule,
        RoleModule,
        PermModule,
        OssModule,
        DocumentModule,
        // 文章管理模块
        ArticleModule,
        CategoryModule,
        ArticleVersionModule,
        AiModule,
        FormModule,
        I18nModule,
        EnvironmentModule,
        CacheModule,
        ServiceOpsModule,
        FederationModule,
        UserProfileQueryModule,
        // 业务功能模块
        ContactModule,
        // WebSocket Gateway
        WSModule,
        // 定时任务
        ScheduleModule,
        // 数据库备份模块
        DatabaseBackupModule,
        // 部署 Webhook 模块
        DeployWebhookModule,
        // 字典管理模块
        DictionaryModule,
        // 统一内容管理（模型工作区；存储为试点期隔离 SQLite，未启用时路由不存在）
        ManagedContentModule,
        MetadataModule,
        NotificationModule,
        // 短链管理模块
        ShortLinkModule,
        // 统一密钥管理模块
        SecretsModule,
        // 部署控制面模块
        DeployModule,
        // 合伙人计划/积分引擎/外部任务 三个模块已整体迁到独立的 partner-service
        // (openspec/changes/extract-partner-service),这里不再注册
        // C端用户模块
        ClientUserModule,
        // C 端 Auth 控制面、Provider Registry 与 Provider Runtime
        ClientAuthModule,
        OAuthModule,
        McpModule,
        // 系统安装模块
        SetupModule,
        SiteModule,
        SiteMenuModule,
        GatewayModule,
        WorkbenchModule,
    ],
    // app module 守卫，统一认证守卫依赖多个服务，而这些服务没有设置全局模块，
    // 所以统一守卫不能在 main.ts 设置全局守卫
    providers: [
        DatabaseStartupService,
        // 初始化守卫 - 优先级最高，在所有其他守卫之前执行
        // 确保系统未初始化时，只有初始化接口可以访问
        {
            provide: APP_GUARD,
            useClass: InitializationGuard,
        },
        // 统一认证守卫 - 在初始化守卫之后执行
        {
            provide: APP_GUARD,
            useClass: UnifiedAuthGuard,
        },
        {
            provide: APP_FILTER,
            useClass: GlobalExceptionFilter,
        },
        {
            provide: APP_INTERCEPTOR,
            useClass: OperationLogInterceptor,
        },
    ],
})
export class AppModule {}
