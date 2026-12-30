import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ValidationPipe, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { verifyGatewayContext } from "@mosaic-base/server-sdk";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";
import { GatewayExceptionFilter } from "./shared/filters/gateway-exception.filter";
import { CommerceAccess } from "./business/commerce/commerce.access";
import { isAllowedCommerceV2PublicRoute } from "./business/commerce/commerce-v2-routes";
import { mountBuyerStorefront } from "./storefront";

async function bootstrap() {
  for (const key of ["SERVICE_IDENTITY_SECRET", "GATEWAY_CONTEXT_SECRET"]) {
    const path = process.env[`${key}_FILE`];
    if (path) process.env[key] = readFileSync(path, "utf8").trim();
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  const serviceKey = process.env.MOSAIC_SERVICE_KEY || process.env.SERVICE_KEY || "order-service";
  app.use(cookieParser());
  app.use((req, res, next) => {
    if (req.method === "GET" && req.path === "/_ready") {
      const local = ["127.0.0.1", "::ffff:127.0.0.1", "::1"].includes(req.socket.remoteAddress ?? "");
      return res.sendStatus(local ? 204 : 404);
    }
    const context = verifyGatewayContext(
      {
        context: headerValue(req.headers["x-mosaic-gateway-context"]),
        signature: headerValue(req.headers["x-mosaic-gateway-signature"]),
      },
      process.env.GATEWAY_CONTEXT_SECRET,
      { audience: serviceKey },
    );
    // V2 discovery reads the private service origin. The public Gateway blocks discovery paths.
    if ((req.method === "GET" || req.method === "HEAD") && req.path === "/.well-known/mosaic-manifest") return next();
    const infrastructure = ["/health", "/metrics-lite", "/.well-known/mosaic-install"];
    if (infrastructure.includes(req.path)) {
      if (context?.plane === "internal") return next();
    } else if (context?.plane === "page" && /^\/(?:storefront|checkout)(?:\/|$)/.test(req.path)
        && (req.method === "GET" || req.method === "HEAD")) {
      if (req.path.startsWith("/checkout") && (context.site || req.get("x-mosaic-portal-origin"))) return res.sendStatus(404);
      res.locals.commerceShopScope = context.scope;
      res.locals.commerceSite = context.site;
      return next();
    } else if (context?.scope === "commerce") {
      if (context.plane === "publicApi" && (req.path.startsWith("/public/v1/") || isAllowedCommerceV2PublicRoute(req.method, req.path))) {
        res.locals.commerceSite = context.site;
        return next();
      }
      if (context.plane === "admin" && req.path.startsWith("/admin/")) return next();
      if (context.plane === "internal" && req.path.startsWith("/v1/")) return next();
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
      requestId: headerValue(req.headers["x-mosaic-request-id"] || req.headers["x-request-id"]),
      traceparent: headerValue(req.headers.traceparent),
      durationMs: Date.now() - started,
    })));
    next();
  });

  app.useStaticAssets(join(process.cwd(), "dist/admin-workspace/browser/assets"), {
    prefix: "/admin/_esmapp/assets/assets/",
    dotfiles: "deny",
    immutable: true,
    maxAge: "1y",
  });
  app.useStaticAssets(join(process.cwd(), "dist/admin"), { prefix: "/admin/" });
  app.getHttpAdapter().get("/admin/admin-embed.js", (_request, response) => {
    response.sendFile(join(process.cwd(), "public/admin-embed.js"));
  });
  mountBuyerStorefront(app, app.get(CommerceAccess), app.get(ConfigService));
  app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
  app.useGlobalFilters(new GatewayExceptionFilter());
  app.enableShutdownHooks();
  const port = app.get(ConfigService).get<string>("APP_PORT") || 8104;
  await app.listen(Number(port), "0.0.0.0");
  Logger.log(`订单服务启动成功: http://localhost:${port}`, "order-service");
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

bootstrap().catch((error) => {
  console.error("订单服务启动失败:", error);
  process.exit(1);
});
