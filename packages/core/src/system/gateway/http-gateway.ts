import type { SiteLoginService } from "../site-login/site-login.service";
import { Express } from "express";
import { createProxyMiddleware } from "http-proxy-middleware";
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { timingSafeEqual } from "node:crypto";
import type { Duplex } from "node:stream";
import {
    joinPortalPath, normalizePortalOrigin, portalPathSuffix, PORTAL_MOUNT_HEADER, PORTAL_ORIGIN_HEADER,
    PORTAL_ROUTING_SECRET_HEADER, PORTAL_ZONE_HEADER,
} from "@mosaic-base/common";
import { GatewayService, type GatewayRouteMatch } from "./gateway.service";
import { mappedPageLocation, pageRedirectStatuses } from "./portal-page-redirect";
import { Logger } from "../../shared/libs/log4js/log4j.util";
import { LOCALE_COOKIE } from "../site/public-locale";
function headerValue(value: string | string[] | undefined) {
    return Array.isArray(value) ? value[0] : value;
}
function isLoopback(ip?: string) {
    return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}

function takePortalOrigin(req: IncomingMessage): string | null | false {
    const secret = process.env.MOSAIC_PORTAL_ROUTING_SECRET;
    const token = req.headers[PORTAL_ROUTING_SECRET_HEADER];
    const origin = req.headers[PORTAL_ORIGIN_HEADER];
    for (const header of [PORTAL_ROUTING_SECRET_HEADER, PORTAL_ORIGIN_HEADER, PORTAL_MOUNT_HEADER, PORTAL_ZONE_HEADER])
        delete req.headers[header];
    if (token === undefined && origin === undefined) return null;
    if (!secret || typeof token !== "string" || Buffer.byteLength(secret) !== Buffer.byteLength(token) ||
        !timingSafeEqual(Buffer.from(secret), Buffer.from(token))) return false;
    delete req.headers["x-mosaic-internal-secret"];
    return normalizePortalOrigin(origin) ?? false;
}

function portalHeaders(route?: GatewayRouteMatch["portal"]): Record<string, string> {
    if (!route) return {};
    const url = new URL(route.origin);
    return {
        [PORTAL_ORIGIN_HEADER]: route.origin,
        [PORTAL_MOUNT_HEADER]: route.prefix || "/",
        [PORTAL_ZONE_HEADER]: route.originalPrefix || "/",
        "x-forwarded-host": url.host,
        "x-forwarded-proto": url.protocol.slice(0, -1),
    };
}

function anonymousPortalRequest(req: IncomingMessage) {
    delete req.headers.authorization;
    const locale = req.headers.cookie?.split(";").map(part => part.trim()).find(part => part.startsWith(LOCALE_COOKIE + "="));
    if (locale) req.headers.cookie = locale;
    else delete req.headers.cookie;
}
const privatePlatformCookie = (name: string) =>
    name.startsWith("__Host-mosaic-") || name.startsWith("_mosaic_site_") ||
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
    portal?: GatewayRouteMatch["portal"];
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
        ...portalHeaders(route.portal),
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
export function mountGateway(expressApp: Express, gatewayService: GatewayService, httpServer?: import("node:http").Server, sites?: SiteLoginService): void {
    // Gateway upgrades resolve a registered upstream. The built-in Engine.IO
    // transport has its own listener and performs its own session authorization.
    httpServer?.on("upgrade", function gatewayUpgrade(req, socket, head) {
        if (req.url?.split("?", 1)[0] === "/socket.io/") return;
        socket.on("error", () => {});
        (socket as any).setTimeout?.(0);
        Logger.log(JSON.stringify({ component: "gateway", event: "upgrade", path: req.url }), "Gateway");
        void (async () => {
            try {
                const origin = takePortalOrigin(req);
                if (origin === false) { socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n"); return; }
                if (origin) {
                    const mapped = await gatewayService.resolvePortal(origin, req.url ?? "/", req.method ?? "GET");
                    if (mapped.kind !== "proxy") {
                        socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
                        return;
                    }
                    if (mapped.anonymous) anonymousPortalRequest(req);
                    proxyUpgrade(req, socket, head, mapped.route);
                    return;
                }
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

    const upstreamPaths = new WeakMap<IncomingMessage, string>();
    const gatewayProxy = createProxyMiddleware({
        target: "http://127.0.0.1",
        changeOrigin: true,
        ws: false,
        router: (req) => (req as any).__mosaicGatewayRoute?.baseUrl,
        pathRewrite: (_path, req) => (req as any).__mosaicGatewayRoute?.localPath,
        onProxyReq: (proxyReq, req) => {
            const route = (req as any).__mosaicGatewayRoute;
            if (route.mappedPage) upstreamPaths.set(req, proxyReq.path);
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
            for (const [key, value] of Object.entries(portalHeaders(route.portal))) proxyReq.setHeader(key, value);
        },
        onProxyRes: (proxyRes, req, res) => {
            const route: GatewayRouteMatch | undefined = (req as any).__mosaicGatewayRoute;
            const requestId = route?.requestId;
            if (route?.portal) {
                proxyRes.headers["cache-control"] = "private, no-store";
                delete proxyRes.headers["cdn-cache-control"];
                delete proxyRes.headers["surrogate-control"];
            }
            const cookies = proxyRes.headers["set-cookie"];
            if (cookies) {
                const allowed = route ? cookies.filter(value => allowResponseCookie(route.plane, value)) : [];
                if (allowed.length) proxyRes.headers["set-cookie"] = allowed;
                else delete proxyRes.headers["set-cookie"];
            }
            const location = proxyRes.headers.location;
            const status = proxyRes.statusCode ?? 0;
            if (route?.mappedPage && typeof location === "string" && (pageRedirectStatuses.has(status) || status === 201)) {
                const upstreamPath = upstreamPaths.get(req);
                const rewritten = upstreamPath && mappedPageLocation(route, upstreamPath, req.method ?? "GET", status, location);
                if (rewritten) proxyRes.headers.location = rewritten;
                else if (status === 201) delete proxyRes.headers.location;
                else {
                    Logger.error(JSON.stringify({ component: "gateway", event: "portal_redirect_rejected", requestId }), "Gateway");
                    res.writeHead(502, { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Request-Id": route.requestId });
                    res.end(JSON.stringify({ code: 502, msg: "Portal redirect unavailable", data: { requestId } }));
                    proxyRes.resume();
                    return;
                }
            } else if (!route?.mappedPage && route && typeof location === "string" && location.startsWith("/")) {
                const basePath = route.targetBasePath || "";
                if (route.portal && basePath && !location.startsWith("//")) {
                    const index = location.search(/[?#]/);
                    const localPath = index < 0 ? location : location.slice(0, index);
                    const suffix = portalPathSuffix(localPath, basePath);
                    if (suffix !== null) proxyRes.headers.location = joinPortalPath(route.portal.prefix, suffix) +
                        (index < 0 ? "" : location.slice(index));
                } else if (location === basePath || (basePath && location.startsWith(`${basePath}/`))) {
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
        const portalOrigin = takePortalOrigin(req);
        try {
            if (portalOrigin === false) return res.status(403).setHeader("Cache-Control", "no-store").end();
            if (sites && await sites.protocol(req, res, portalOrigin)) return;
            if (portalOrigin) {
                const authorized = await sites?.authorizeApi(req, res, portalOrigin, gatewayService);
                if (authorized === true) return;
                if (authorized) {
                    anonymousPortalRequest(req);
                    authorized.portal = { origin: portalOrigin, prefix: "", originalPrefix: "" };
                    (req as any).__mosaicGatewayRoute = authorized;
                    return gatewayProxy(req, res, next);
                }
                res.setHeader("Cache-Control", "private, no-store");
                const mapped = await gatewayService.resolvePortal(
                    portalOrigin, req.originalUrl, req.method, headerValue(req.headers["x-request-id"]), headerValue(req.headers.traceparent),
                );
                if (mapped.kind === "error") return res.status(mapped.status).json({
                    code: mapped.status,
                    msg: mapped.status === 503 ? "Portal route unavailable" : "Portal route not found",
                });
                if (mapped.kind === "redirect") return res.redirect(mapped.status, mapped.location);
                if (mapped.kind === "core") {
                    anonymousPortalRequest(req);
                    req.headers[PORTAL_ORIGIN_HEADER] = portalOrigin;
                    req.url = mapped.path;
                    return next();
                }
                await sites?.page(req, res, mapped.route, portalOrigin, gatewayService);
                if (mapped.anonymous) anonymousPortalRequest(req);
                (req as any).__mosaicGatewayRoute = mapped.route;
                return gatewayProxy(req, res, next);
            }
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
            if ((portalOrigin || req.originalUrl.startsWith("/api/site-oidc/")) && !res.headersSent) return res.status(503).json({ code: 503, msg: "Portal directory unavailable" });
            return next(error);
        }
    });
}
