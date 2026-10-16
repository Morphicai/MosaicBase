import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { join } from "node:path";
import { ValidationPipe, Logger } from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { ConfigService } from "@nestjs/config";
import { verifyGatewayContext } from "@mosaic-base/server-sdk";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";
import { GatewayExceptionFilter } from "./shared/filters/gateway-exception.filter";

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { cors: true, rawBody: true });
  app.use((req, res, next) => {
    if (process.env.NODE_ENV !== "production") return next();
    const context = verifyGatewayContext(
      {
        context: headerValue(req.headers["x-optimus-gateway-context"]),
        signature: headerValue(req.headers["x-optimus-gateway-signature"]),
      },
      process.env.SERVICE_TOKEN_SECRET,
      { audience: "order-service" },
    );
    if (context) return next();
    const internalSecret = process.env.OPTIMUS_INTERNAL_CALL_SECRET;
    const supplied = headerValue(req.headers["x-optimus-internal-secret"]);
    if (internalSecret && supplied === internalSecret && ["/health", "/metrics-lite", "/.well-known/optimus-manifest"].includes(req.path)) {
      return next();
    }
    return res.status(404).json({ code: 404, msg: "Not found" });
  });

  app.use((req, res, next) => {
    const started = Date.now();
    res.once("finish", () => console.log(JSON.stringify({
      component: "service",
      service: "order-service",
      event: "access",
      method: req.method,
      path: req.path,
      status: res.statusCode,
      requestId: headerValue(req.headers["x-optimus-request-id"] || req.headers["x-request-id"]),
      traceparent: headerValue(req.headers.traceparent),
      durationMs: Date.now() - started,
    })));
    next();
  });

  // Nest 编译入口位于 dist/src；静态 admin 产物保留在包根 public/。
  // Gateway 把 /admin/{scope}/admin-embed.js 改写为本地 /admin/admin-embed.js。
  // 这里将这个局部前缀映射回 public 根的共享 embed SDK。
  app.useStaticAssets(join(__dirname, "..", "..", "public"), { prefix: "/admin" });
  app.useStaticAssets(join(__dirname, "..", "..", "public"));
  const swagger = new DocumentBuilder().setTitle("Order Service").setVersion("0.0.1").addBearerAuth().build();
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, swagger));
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.useGlobalFilters(new GatewayExceptionFilter());
  app.use(cookieParser());
  const port = app.get(ConfigService).get<string>("APP_PORT") || 8104;
  await app.listen(port);
  Logger.log(`订单服务启动成功: http://localhost:${port}`, "order-service");
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

bootstrap().catch((error) => {
  console.error("订单服务启动失败:", error);
  process.exit(1);
});
