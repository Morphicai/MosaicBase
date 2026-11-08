import { Express } from "express";
import { createProxyMiddleware } from "http-proxy-middleware";
import { GatewayService } from "./gateway.service";
import { Logger } from "../../shared/libs/log4js/log4j.util";
function headerValue(value: string | string[] | undefined) {
    return Array.isArray(value) ? value[0] : value;
}
function isLoopback(ip?: string) {
    return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}
const privatePlatformCookie = (name: string) =>
    name === "mosaic_admin_session" ||
    name.startsWith("mosaic_embed_") ||
    name === "clientRefreshToken" ||
    name === "authPendingLink";
const cookieName = (value: string) => value.split("=", 1)[0].trim();
function filterRequestCookies(plane: string, value?: string) {
    if (plane !== "page" && plane !== "publicApi") return "";
    return (value || "")
        .split(";")
        .map((part) => part.trim())
        .filter((part) => part.includes("=") && !privatePlatformCookie(cookieName(part)))
        .join("; ");
}
/** Shared production middleware; mount before any body parser. */
export function mountGateway(expressApp: Express, gatewayService: GatewayService): void {
    const gatewayProxy = createProxyMiddleware({
        target: "http://127.0.0.1",
        changeOrigin: true,
        ws: true,
        router: (req) => (req as any).__optimusGatewayRoute.baseUrl,
        pathRewrite: (_path, req) => (req as any).__optimusGatewayRoute.localPath,
        onProxyReq: (proxyReq, req) => {
            const route = (req as any).__optimusGatewayRoute;
            // This credential authorizes entry to the platform, never the upstream.
            proxyReq.removeHeader('X-Optimus-Internal-Secret');
            const cookie = filterRequestCookies(route.plane, headerValue(req.headers.cookie));
            if (cookie) proxyReq.setHeader("Cookie", cookie);
            else proxyReq.removeHeader("Cookie");
            proxyReq.setHeader("X-Optimus-Gateway", "1");
            proxyReq.setHeader("X-Optimus-Plane", route.plane);
            proxyReq.setHeader("X-Optimus-Scope", route.scope);
            proxyReq.setHeader("X-Optimus-Audience", route.serviceKey);
            proxyReq.setHeader("X-Optimus-Request-Id", route.requestId);
            proxyReq.setHeader("traceparent", route.traceparent);
            proxyReq.setHeader("X-Optimus-Gateway-Context", route.context);
            proxyReq.setHeader("X-Optimus-Gateway-Signature", route.signature);
        },
        onProxyRes: (proxyRes, req) => {
            const requestId = (req as any).__optimusGatewayRoute?.requestId;
            const route = (req as any).__optimusGatewayRoute;
            const cookies = proxyRes.headers["set-cookie"];
            if (cookies) {
                const allowed =
                    route && ["page", "publicApi"].includes(route.plane)
                        ? cookies.filter(
                              (value) =>
                                  !privatePlatformCookie(cookieName(value)) &&
                                  cookieName(value) !== "clientAccessToken",
                          )
                        : [];
                if (allowed.length) proxyRes.headers["set-cookie"] = allowed;
                else delete proxyRes.headers["set-cookie"];
            }
            const location = proxyRes.headers.location;
            if (route && typeof location === "string" && location.startsWith("/")) {
                const basePath = route.targetBasePath || "";
                if (location === basePath || (basePath && location.startsWith(`${basePath}/`))) {
                    const externalPrefix =
                        route.externalPrefix !== undefined
                            ? route.externalPrefix
                            : route.plane === "page"
                            ? `/${route.scope}`
                            : `/${route.plane === "publicApi" ? "api" : route.plane}/${route.scope}`;
                    proxyRes.headers.location = `${externalPrefix}${location.slice(basePath.length) || "/"}`;
                }
            }
            if (requestId && !proxyRes.headers["x-request-id"]) proxyRes.headers["x-request-id"] = requestId;
            Logger.log(
                JSON.stringify({
                    component: "gateway",
                    event: "access",
                    method: req.method,
                    path: req.path,
                    plane: (req as any).__optimusGatewayRoute?.plane,
                    scope: (req as any).__optimusGatewayRoute?.scope,
                    status: proxyRes.statusCode,
                    requestId,
                }),
                "Gateway",
            );
        },
        onError: (error, req, res) => {
            const requestId = (req as any).__optimusGatewayRoute?.requestId;
            Logger.error(
                JSON.stringify({
                    component: "gateway",
                    event: "upstream_error",
                    path: req.path,
                    requestId,
                    error: error.message,
                }),
                "Gateway",
            );
            if (!res.headersSent) {
                res.writeHead(502, { "Content-Type": "application/json", "X-Request-Id": requestId || "" });
                res.end(JSON.stringify({ code: 502, msg: "上游服务暂不可用", data: { requestId } }));
            }
        },
    });

    // Gateway 在 body parser 之前运行，保证上传、SSE、WebSocket 和原始请求体不被提前消费。
    expressApp.use(async (req, res, next) => {
        try {
            const route = await gatewayService.resolve(
                req.originalUrl,
                req.headers["x-request-id"] as string | undefined,
                req.headers.traceparent as string | undefined,
                {
                    authorization: headerValue(req.headers.authorization),
                    internalSecret: headerValue(req.headers["x-optimus-internal-secret"]),
                    loopback: isLoopback(req.ip),
                },
            );
            if (!route) return next();
            if ("kind" in route && route.kind === "unavailable") {
                res.setHeader("X-Request-Id", route.requestId);
                const forbidden = route.reason === "forbidden";
                return res.status(forbidden ? 403 : 404).json({
                    code: forbidden ? 403 : 404,
                    msg: forbidden ? "Gateway Internal Plane 需要服务身份" : "Gateway 路由不可用",
                    data: { scope: route.scope, plane: route.plane, requestId: route.requestId },
                });
            }
            (req as any).__optimusGatewayRoute = route;
            return gatewayProxy(req, res, next);
        } catch (error) {
            return next(error);
        }
    });
}
