import { Express } from "express";
import { createProxyMiddleware } from "http-proxy-middleware";
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import type { Duplex } from "node:stream";
import { GatewayService } from "./gateway.service";
import { Logger } from "../../shared/libs/log4js/log4j.util";
import { LOCALE_COOKIE } from "../site/public-locale";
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
const allowResponseCookie = (plane: string, value: string) => {
    const name = cookieName(value);
    return (plane === "page" || plane === "publicApi") &&
        !privatePlatformCookie(name) && name !== "clientAccessToken" && name !== LOCALE_COOKIE;
};
function filterRequestCookies(plane: string, value?: string) {
    if (plane !== "page" && plane !== "publicApi") return "";
    return (value || "")
        .split(";")
        .map((part) => part.trim())
        .filter((part) => part.includes("=") && !privatePlatformCookie(cookieName(part)))
        .join("; ");
}
type GatewayUpgradeRoute = {
    baseUrl: string;
    localPath: string;
    plane: string;
    scope: string;
    serviceKey: string;
    requestId: string;
    traceparent: string;
    context: string;
    signature: string;
};

/** WebSocket 等 HTTP Upgrade 的上游隧道:与普通请求同一套 Cookie 过滤与签名上下文头。 */
function proxyUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, route: GatewayUpgradeRoute) {
    socket.on("error", () => { /* 客户端提前断开等情形,吞掉避免无主 error 事件打崩进程 */ });
    const target = new URL(route.baseUrl);
    const cookie = filterRequestCookies(route.plane, headerValue(req.headers.cookie));
    const headers: OutgoingHttpHeaders = {
        ...req.headers,
        host: target.host,
        "X-Mosaic-Gateway": "1",
        "X-Mosaic-Plane": route.plane,
        "X-Mosaic-Scope": route.scope,
        "X-Mosaic-Audience": route.serviceKey,
        "X-Mosaic-Request-Id": route.requestId,
        traceparent: route.traceparent,
        "X-Mosaic-Gateway-Context": route.context,
        "X-Mosaic-Gateway-Signature": route.signature,
    };
    delete headers["x-mosaic-internal-secret"];
    if (cookie) headers.cookie = cookie;
    else delete headers.cookie;
    const outgoing = (target.protocol === "https:" ? httpsRequest : httpRequest)({
        hostname: target.hostname,
        port: target.port || (target.protocol === "https:" ? 443 : 80),
        path: route.localPath,
        method: req.method,
        headers,
    agent: false,  // upgrade 请求禁用 keep-alive 连接池:复用池化 socket 会让握手随机失效
    });
    outgoing.on("upgrade", (upRes, upSocket, upHead) => {
        Logger.log(JSON.stringify({ component: "gateway", event: "upgrade_tunnel", path: req.url, status: upRes.statusCode }), "Gateway");
        upSocket.on("error", () => socket.destroy());
        socket.on("error", () => upSocket.destroy());
        const lines = [`HTTP/1.1 ${upRes.statusCode || 101} ${upRes.statusMessage || "Switching Protocols"}`];
        for (const [key, value] of Object.entries(upRes.headers)) {
            if (key === "set-cookie") {
                for (const cookie of Array.isArray(value) ? value : value ? [value] : []) {
                    if (allowResponseCookie(route.plane, cookie)) lines.push(`Set-Cookie: ${cookie}`);
                }
            } else if (value !== undefined) {
                lines.push(`${key}: ${Array.isArray(value) ? value.join(", ") : value}`);
            }
        }
        socket.write(`${lines.join("\r\n")}\r\n\r\n`);
        if (upHead?.length) socket.write(upHead);
        if (head?.length) upSocket.write(head);
        upSocket.on("error", () => socket.destroy());
        socket.on("error", () => upSocket.destroy());
        upSocket.on("close", () => socket.destroy());
        socket.on("close", () => upSocket.destroy());
        upSocket.pipe(socket);
        socket.pipe(upSocket);
    });
    outgoing.on("response", (upRes) => {
        Logger.log(JSON.stringify({ component: "gateway", event: "upgrade_response", path: req.url, status: upRes.statusCode }), "Gateway");
        // end() 保证状态行送达客户端后再关连接;write+destroy 会把缓冲字节直接丢掉。
        socket.end(`HTTP/1.1 ${upRes.statusCode || 502} ${upRes.statusMessage || "Bad Gateway"}\r\nConnection: close\r\n\r\n`);
        upRes.resume();
    });
    outgoing.on("error", (error) => {
        Logger.error(JSON.stringify({ component: "gateway", event: "upgrade_tunnel_error", path: req.url, error: (error as Error)?.message }), "Gateway");
        socket.destroy();
    });
    outgoing.end();
}

/** Shared production middleware; mount before any body parser. */
export function mountGateway(expressApp: Express, gatewayService: GatewayService, httpServer?: import("node:http").Server): void {
    // Gateway upgrades resolve a registered upstream. The built-in Engine.IO
    // transport has its own listener and performs its own session authorization.
    httpServer?.on("upgrade", function gatewayUpgrade(req, socket, head) {
        if (req.url?.split("?", 1)[0] === "/socket.io/") return;
        socket.on("error", () => {});
        (socket as any).setTimeout?.(0);
        Logger.log(JSON.stringify({ component: "gateway", event: "upgrade", path: req.url }), "Gateway");
        void (async () => {
            try {
                const route = await gatewayService.resolve(
                    req.url ?? "/",
                    headerValue(req.headers["x-request-id"]),
                    headerValue(req.headers.traceparent),
                    {
                        authorization: headerValue(req.headers.authorization),
                        internalSecret: headerValue(req.headers["x-mosaic-internal-secret"]),
                        loopback: isLoopback(req.socket?.remoteAddress),
                    },
                );
                Logger.log(JSON.stringify({ component: "gateway", event: "upgrade_resolved", path: req.url, route: route ? ("kind" in route ? route.kind : route.baseUrl) : null }), "Gateway");
                if (!route || "kind" in route) {
                    socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
                    return;
                }
                proxyUpgrade(req, socket, head, route as GatewayUpgradeRoute);
            } catch (error) {
                Logger.error(JSON.stringify({ component: "gateway", event: "upgrade_error", path: req.url, error: (error as Error)?.message }), "Gateway");
                socket.destroy();
            }
        })();
    });

    const gatewayProxy = createProxyMiddleware({
        target: "http://127.0.0.1",
        changeOrigin: true,
        ws: false,
        router: (req) => (req as any).__mosaicGatewayRoute?.baseUrl,
        pathRewrite: (_path, req) => (req as any).__mosaicGatewayRoute?.localPath,
        onProxyReq: (proxyReq, req) => {
            const route = (req as any).__mosaicGatewayRoute;
            // This credential authorizes entry to the platform, never the upstream.
            proxyReq.removeHeader('X-Mosaic-Internal-Secret');
            const cookie = filterRequestCookies(route.plane, headerValue(req.headers.cookie));
            if (cookie) proxyReq.setHeader("Cookie", cookie);
            else proxyReq.removeHeader("Cookie");
            proxyReq.setHeader("X-Mosaic-Gateway", "1");
            proxyReq.setHeader("X-Mosaic-Plane", route.plane);
            proxyReq.setHeader("X-Mosaic-Scope", route.scope);
            proxyReq.setHeader("X-Mosaic-Audience", route.serviceKey);
            proxyReq.setHeader("X-Mosaic-Request-Id", route.requestId);
            proxyReq.setHeader("traceparent", route.traceparent);
            proxyReq.setHeader("X-Mosaic-Gateway-Context", route.context);
            proxyReq.setHeader("X-Mosaic-Gateway-Signature", route.signature);
        },
        onProxyRes: (proxyRes, req) => {
            const requestId = (req as any).__mosaicGatewayRoute?.requestId;
            const route = (req as any).__mosaicGatewayRoute;
            const cookies = proxyRes.headers["set-cookie"];
            if (cookies) {
                const allowed = route ? cookies.filter(value => allowResponseCookie(route.plane, value)) : [];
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
                    plane: (req as any).__mosaicGatewayRoute?.plane,
                    scope: (req as any).__mosaicGatewayRoute?.scope,
                    status: proxyRes.statusCode,
                    requestId,
                }),
                "Gateway",
            );
        },
        onError: (error, req, res) => {
            const requestId = (req as any).__mosaicGatewayRoute?.requestId;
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
            if (res && typeof (res as any).writeHead === "function") {
                if (!res.headersSent) {
                    res.writeHead(502, { "Content-Type": "application/json", "X-Request-Id": requestId || "" });
                    res.end(JSON.stringify({ code: 502, msg: "上游服务暂不可用", data: { requestId } }));
                }
            } else (res as any)?.destroy?.();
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
                    internalSecret: headerValue(req.headers["x-mosaic-internal-secret"]),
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
            (req as any).__mosaicGatewayRoute = route;
            return gatewayProxy(req, res, next);
        } catch (error) {
            return next(error);
        }
    });
}
