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
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { cors: true });
  app.use((req, res, next) => {
    if (process.env.NODE_ENV !== "production") return next();
    const context = verifyGatewayContext(
      {
        context: headerValue(req.headers["x-optimus-gateway-context"]),
        signature: headerValue(req.headers["x-optimus-gateway-signature"]),
      },
      process.env.SERVICE_TOKEN_SECRET,
      { audience: "marketing-service" },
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
      service: "marketing-service",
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

  // The embed page and the admin API share the `admin` Gateway plane, but the
  // service controllers intentionally stay at their local root paths. Mount
  // the built admin assets at root so `/admin/{scope}/...` can rewrite to both
  // `/assets/...` and `/appointment/list` without inventing a second API prefix.
  // Nest 编译入口位于 dist/src；静态 admin 产物保留在包根 public/。
  app.useStaticAssets(join(__dirname, "..", "..", "public", "admin"), { prefix: "/" });
  // Gateway 把 /admin/{scope}/admin-embed.js 改写为本地 /admin/admin-embed.js。
  // 这里将这个局部前缀映射回 public 根的共享 embed SDK。
  app.useStaticAssets(join(__dirname, "..", "..", "public"), { prefix: "/admin" });
  app.useStaticAssets(join(__dirname, "..", "..", "public"));
  const swagger = new DocumentBuilder().setTitle("Marketing Service").setVersion("0.0.1").addBearerAuth().build();
  SwaggerModule.setup("docs", app, SwaggerModule.createDocument(app, swagger));
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
  app.useGlobalFilters(new GatewayExceptionFilter());
  app.use(cookieParser());
  const port = app.get(ConfigService).get<string>("APP_PORT") || 8102;
  await app.listen(port);
  Logger.log(`营销服务启动成功: http://localhost:${port}`, "marketing-service");
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
bootstrap().catch((error) => { console.error("营销服务启动失败:", error); process.exit(1); });
