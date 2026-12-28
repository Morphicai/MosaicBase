// IMPORTANT: Make sure to import `instrument.ts` at the top of your file.
import "./instrument";

import rateLimit from "express-rate-limit";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import * as Sentry from "@sentry/nestjs";

import express from "express";

import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { ConfigService } from "@nestjs/config";
import { Connection } from "typeorm";
import { useContainer } from "class-validator";
import { BRAND_NAME } from "@mosaic-base/brand";

import { AppModule } from "./app.module";
import { SiteLoginService } from "./system/site-login/site-login.service";
import { mountGateway } from "./system/gateway/http-gateway";
import { GatewayService } from "./system/gateway/gateway.service";
import { CapabilityRegistry } from "./system/federation/capability-registry.service";
import { CapabilityArtifacts } from "./system/federation/capability-artifacts";
import { mountRegistryAssets } from "./system/federation/registry-assets";
import { CapabilityIdentity, mfCredentialHeader } from "./system/federation/capability-identity.service";

import { logger } from "./shared/libs/log4js/logger.middleware";
import { Logger } from "./shared/libs/log4js/log4j.util";
import { TransformInterceptor } from "./shared/libs/log4js/transform.interceptor";
import { HttpExceptionsFilter } from "./shared/libs/log4js/http-exceptions-filter";
import { ExceptionsFilter } from "./shared/libs/log4js/exceptions-filter";
import { initializeLogDirectory } from "./shared/utils/log-init";
import { requestStatsMiddleware } from "./shared/utils/request-stats";
import { SentryLoggerService } from "./shared/libs/sentry-logger.service";
import { SiteService } from "./system/site/site.service";
import { parseMessagingHook } from "./system/messaging/notification-hooks.controller";
import { OAuthService } from "./system/oauth/oauth.service";
import { McpService } from "./system/mcp/mcp.service";

async function bootstrap() {
    // 初始化日志目录
    try {
        initializeLogDirectory();
    } catch (error) {
        console.error("Failed to initialize logging system:", error.message);
        Sentry.captureException(error, {
            tags: { component: "log-init", phase: "startup" },
        });
        process.exit(1);
    }

    let app;
    try {
        // 使用自定义 Logger 来捕获所有日志并上报到 Sentry
        app = await NestFactory.create(AppModule, {
            cors: true,
            logger: new SentryLoggerService(),
            bodyParser: false,
        });

        // Upgrade the physical schema before bootstrap hooks, probes or Setup
        // use it. Running migrations must never create an installation record.
        await app.get(Connection).runMigrations({ transaction: "each" });

        // 启用 class-validator 的依赖注入
        // 这样自定义验证装饰器可以注入 NestJS 的服务
        useContainer(app.select(AppModule), { fallbackOnErrors: true });
    } catch (error) {
        console.error("Failed to create NestJS application:", error);
        Sentry.captureException(error, {
            tags: { component: "app-creation", phase: "startup" },
        });
        // 确保 Sentry 有时间发送错误
        await Sentry.flush(2000);
        process.exit(1);
    }

    // 设置访问频率 - 已大幅放宽限制
    app.use(
        rateLimit({
            windowMs: 15 * 60 * 1000, // 15分钟
            max: 100000, // 限制15分钟内最多只能访问100000次（已大幅放宽）
        }),
    );

    // Decide the public Host before platform handlers consume the request. A verified
    // mapped browser asset may be rewritten into the existing registry asset handler.
    const server = app.getHttpAdapter().getInstance();
    mountGateway(server, app.get(GatewayService), app.getHttpServer(), app.get(SiteLoginService));
    server.use(app.get(OAuthService).protocolMiddleware());
    server.use("/mcp", app.get(McpService).bearerMiddleware());

    const mfIdentity = app.get(CapabilityIdentity);
    mountRegistryAssets(app.getHttpAdapter().getInstance(), app.get(CapabilityRegistry), app.get(CapabilityArtifacts), async (request, asset) => {
        const allowed = new Set(await mfIdentity.consumer(request.headers[mfCredentialHeader]));
        return asset.capabilities.length > 0 && asset.capabilities.every(id => allowed.has(id));
    });
    const config = app.get(ConfigService);

    // 设置 api 访问前缀（排除 OAuth/MCP 端点）
    const prefix = config.get("app.prefix") as string;
    const messagingPath = `/${prefix.replace(/^\/+|\/+$/g, "")}/messaging`;
    const githubWebhookPath = `/${prefix.replace(/^\/+|\/+$/g, "")}/system/deploy/repositories/github/webhook`;
    app.setGlobalPrefix(prefix, {
        exclude: [
            "/.well-known/oauth-protected-resource",
            "/.well-known/oauth-protected-resource/mcp",
            "/oauth/interaction/:uid",
            "/oauth/interaction/:uid/session",
            "/oauth/interaction/:uid/consent",
            "/oauth/clients/:clientId/revoke",
            "/mcp",
        ],
    });

    const swaggerOptions = new DocumentBuilder()
        .setTitle(`${BRAND_NAME} API`)
        .setDescription(`${BRAND_NAME} 平台接口文档`)
        .setVersion("0.0.1")
        .addBearerAuth()
        .addTag("文章管理", "文章的创建、查询、更新、发布和删除操作")
        .addTag("分类管理", "文章分类的管理，包括内置分类和自定义分类")
        .addTag("文章版本管理", "文章版本控制、历史记录和版本回退功能")
        .build();
    const document = SwaggerModule.createDocument(app, swaggerOptions);
    // 项目依赖当前文档功能，最好不要改变当前地址
    // 生产环境使用 nginx 可以将当前文档地址 屏蔽外部访问
    SwaggerModule.setup("/api/docs", app, document);

    // 必须注册在 mountGateway 之后:被 Gateway 代理转发的页面响应由上游应用
    // 自己持有安全头(Next 页面需要内联 flight 脚本,平台 CSP 的 script-src 'self'
    // 会把代理页的水合整个拦死——白屏)。helmet 只覆盖平台自产响应(Nest 路由/回退)。
    app.use(
        helmet({
            frameguard: process.env.NODE_ENV === "development" ? false : { action: "sameorigin" },
            contentSecurityPolicy: {
                directives: {
                    defaultSrc: ["'self'"],
                    styleSrc: ["'self'", "'unsafe-inline'"],
                    scriptSrc: ["'self'"],
                    // 允许加载来自任何 HTTPS 源的图片（包括对象存储等）
                    imgSrc: ["'self'", "data:", "https:"],
                },
            },
        }),
    );

    // 全局验证
    app.useGlobalPipes(
        new ValidationPipe({
            transform: true,
            enableDebugMessages: true, // 开发环境
            disableErrorMessages: false,
        }),
    );

    // 日志
    app.use(`${messagingPath}/receipts`, rateLimit({ windowMs: 60_000, max: 600 }),
        express.raw({ limit: "32kb", type: "application/json", inflate: false }));
    app.use(githubWebhookPath, rateLimit({ windowMs: 60_000, max: 600 }),
        express.raw({ limit: "64kb", type: "application/json", inflate: false }));
    app.use(`${messagingPath}/hooks`, rateLimit({ windowMs: 60_000, max: 600,
        message: { error: { http_code: 429, message: "SMS hook rate limit reached" } },
    }), parseMessagingHook);
    const applicationJsonParser = express.json({ limit: "50mb" });
    const applicationFormParser = express.urlencoded({ extended: true, limit: "50mb" });
    app.use((req, res, next) => req.path === "/mcp" ? next() : applicationJsonParser(req, res, next));
    app.use((req, res, next) => req.path === "/mcp" ? next() : applicationFormParser(req, res, next));
    // client-user 的登录态整个建立在 httpOnly cookie 上（controller 写、守卫读、
    // refresh 从 cookie 取 refreshToken），没有这行 req.cookies 永远是 undefined，
    // C 端 cookie 认证等于全线失效——它缺席了很久，别再删
    app.use(cookieParser());
    app.use(logger);
    // 请求量与耗时的进程内采样,/metrics-lite 消费
    app.use(requestStatsMiddleware);
    // 使用全局拦截器打印出参
    app.useGlobalInterceptors(new TransformInterceptor());
    // 所有异常
    app.useGlobalFilters(new ExceptionsFilter());
    const site = app.get(SiteService);
    app.useGlobalFilters(new HttpExceptionsFilter(() => site.enabledLanguages()));
    // 获取配置端口
    const port = (config.get("app.port") as number) || 8084;
    const listenHost = process.env.APP_LISTEN_HOST;

    if (process.env.MOSAIC_PAYLOAD_SQLITE_PILOT_DIR || process.env.MOSAIC_CONTENT_POSTGRES_URL) {
        app.enableShutdownHooks(["SIGINT", "SIGTERM"]);
    }
    if (listenHost) await app.listen(port, listenHost);
    else await app.listen(port);

    const appLocalPath = await app.getUrl();

    Logger.log(appLocalPath, "服务启动成功");
}

bootstrap().catch((error) => {
    console.error("Application failed to start:", error);
    Sentry.captureException(error, {
        tags: { component: "bootstrap", phase: "startup" },
        level: "fatal",
    });
    // 确保 Sentry 有时间发送错误
    Sentry.flush(2000).then(() => {
        process.exit(1);
    });
});
