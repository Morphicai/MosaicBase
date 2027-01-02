import type { SiteLoginService } from "../site-login/site-login.service";
import { Express } from "express";
import { createProxyMiddleware } from "http-proxy-middleware";
import { request as httpRequest, type IncomingMessage, type OutgoingHttpHeaders } from "node:http";
import { request as httpsRequest } from "node:https";
import { timingSafeEqual } from "node:crypto";
import type { Duplex } from "node:stream";
import {
    joinPortalPath, MOSAIC_PAGE_MOUNT_HEADER, normalizePortalOrigin, portalPathSuffix, PORTAL_MOUNT_HEADER, PORTAL_ORIGIN_HEADER,
    PORTAL_ROUTING_SECRET_HEADER, PORTAL_ZONE_HEADER, PORTAL_UPSTREAM_HEADER, PORTAL_SESSION_REALM_HEADER,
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
    for (const header of [PORTAL_ROUTING_SECRET_HEADER, PORTAL_ORIGIN_HEADER, PORTAL_MOUNT_HEADER, PORTAL_ZONE_HEADER, PORTAL_UPSTREAM_HEADER, PORTAL_SESSION_REALM_HEADER, MOSAIC_PAGE_MOUNT_HEADER])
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
        ...(route.upstreamPrefix && { [PORTAL_UPSTREAM_HEADER]: route.upstreamPrefix }),
        ...(route.sessionRealm && { [PORTAL_SESSION_REALM_HEADER]: route.sessionRealm }),
        "x-forwarded-host": url.host,
        "x-forwarded-proto": url.protocol.slice(0, -1),
    };
}

function anonymousPortalRequest(req: IncomingMessage, allowLocaleCookie = true) {
    delete req.headers.authorization;
    delete req.headers["proxy-authorization"];
    for (const key of Object.keys(req.headers)) {
        const lower = key.toLowerCase();
        if (lower.startsWith("x-mosaic-") && lower !== "x-mosaic-client-ip") delete req.headers[key];
    }
    if (!allowLocaleCookie) {
        delete req.headers.cookie;
        delete req.headers["accept-language"];
        return;
    }
    const matches = (req.headers.cookie ?? "")
        .split(";")
        .map(part => part.trim())
        .filter(part => part.startsWith(LOCALE_COOKIE + "="));
    if (matches.length === 1) req.headers.cookie = matches[0];
    else delete req.headers.cookie;
}
const CACHEABLE_PORTAL_STATUSES = new Set([200, 301, 304, 308]);
const CACHE_DIRECTIVE_TOKEN = /^[!#$%&'*+\-.^_`|~0-9a-z]+$/;
function isPublicCacheControl(value: string | string[] | number | undefined): boolean {
    if (value === undefined || typeof value === "number") return false;
    const raw = Array.isArray(value) ? value.join(",") : value;
    let hasPublic = false;
    let index = 0;
    while (index < raw.length) {
        while (index < raw.length && (raw[index] === "," || raw[index] === " " || raw[index] === "\t")) index++;
        if (index >= raw.length) break;
        const start = index;
        while (index < raw.length && raw[index] !== "," && raw[index] !== "=" && raw[index] !== " " && raw[index] !== "\t") index++;
        const name = raw.slice(start, index).toLowerCase();
        if (!CACHE_DIRECTIVE_TOKEN.test(name)) return false;
        while (index < raw.length && (raw[index] === " " || raw[index] === "\t")) index++;
        let hasValue = false;
        if (raw[index] === "=") {
            hasValue = true;
            index++;
            while (index < raw.length && (raw[index] === " " || raw[index] === "\t")) index++;
            if (raw[index] === '"') {
                index++;
                let closed = false;
                while (index < raw.length) {
                    if (raw[index] === "\\") { index += 2; continue; }
                    if (raw[index] === '"') { index++; closed = true; break; }
                    index++;
                }
                if (!closed) return false;
            } else {
                while (index < raw.length && raw[index] !== "," && raw[index] !== " " && raw[index] !== "\t") index++;
            }
            while (index < raw.length && (raw[index] === " " || raw[index] === "\t")) index++;
        }
        if (index < raw.length && raw[index] !== ",") return false;
        if (name === "private" || name === "no-store") return false;
        if (name === "public") {
            if (hasValue) return false;
            hasPublic = true;
        }
        if (raw[index] === ",") index++;
    }
    return hasPublic;
}
function isCdnCacheHeader(name: string): boolean {
    const lower = name.toLowerCase();
    return lower === "cdn-cache-control" ||
        lower === "surrogate-control" ||
        lower === "fastly-cache-control" ||
        /^[a-z0-9-]+-cdn-cache-control$/.test(lower);
}
function ensureVary(existing: string | string[] | number | undefined, required: readonly string[]): string {
    const tokens = (Array.isArray(existing) ? existing.join(",") : typeof existing === "string" ? existing : "")
        .split(",")
        .map(part => part.trim())
        .filter(Boolean);
    if (tokens.includes("*")) return "*";
    for (const name of required) {
        if (!tokens.some(token => token.toLowerCase() === name.toLowerCase())) tokens.push(name);
    }
    return tokens.join(", ");
}
function parseExactOrigin(value: string): string | null {
    if (!value || /[\x00-\x20\x7f]/.test(value)) return null;
    try {
        const parsed = new URL(value);
        if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
            parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) return null;
        if (parsed.hostname.endsWith(".")) return null;
        return parsed.origin === value.toLowerCase() ? parsed.origin : null;
    } catch {
        return null;
    }
}
function applyCorePortalCachePolicy(req: IncomingMessage, res: import("express").Response, publicCache: boolean): void {
    const originalWriteHead = res.writeHead.bind(res);
    res.writeHead = ((statusCode: number, ...args: any[]) => {
        let statusMessage: string | undefined;
        let rawHeaders: unknown;
        if (typeof args[0] === "string") {
            statusMessage = args[0];
            rawHeaders = args[1];
        } else {
            rawHeaders = args[0];
        }
        let argCacheControl: string | string[] | number | undefined;
        let argVary: string | string[] | number | undefined;
        let argHasSetCookie = false;
        const headerEntries: Array<[string, any]> = [];
        const hasExplicitHeaders = rawHeaders !== undefined && rawHeaders !== null;
        if (Array.isArray(rawHeaders)) {
            if (rawHeaders.length > 0 && Array.isArray(rawHeaders[0])) {
                for (const pair of rawHeaders as Array<[string, any]>) headerEntries.push([String(pair[0]), pair[1]]);
            } else {
                for (let index = 0; index + 1 < rawHeaders.length; index += 2) {
                    headerEntries.push([String(rawHeaders[index]), rawHeaders[index + 1]]);
                }
            }
        } else if (hasExplicitHeaders && typeof rawHeaders === "object") {
            for (const [key, value] of Object.entries(rawHeaders as Record<string, unknown>)) headerEntries.push([key, value]);
        }
        for (const [key, value] of headerEntries) {
            const lower = key.toLowerCase();
            if (lower === "cache-control") argCacheControl = value as any;
            else if (lower === "vary") argVary = value as any;
            else if (lower === "set-cookie" && (Array.isArray(value) ? value.length > 0 : Boolean(value))) argHasSetCookie = true;
        }
        const effectiveCacheControl = argCacheControl !== undefined ? argCacheControl : res.getHeader("cache-control");
        const effectiveVary = argVary !== undefined ? argVary : res.getHeader("vary");
        const existingSetCookie = res.getHeader("set-cookie");
        const hasSetCookie = argHasSetCookie || Boolean(Array.isArray(existingSetCookie) ? existingSetCookie.length : existingSetCookie);
        const method = (req.method ?? "GET").toUpperCase();
        const canPublicCache = Boolean(
            publicCache &&
            !req.headers.cookie &&
            (method === "GET" || method === "HEAD") &&
            CACHEABLE_PORTAL_STATUSES.has(statusCode) &&
            !hasSetCookie &&
            isPublicCacheControl(effectiveCacheControl),
        );
        let sanitizedHeaders: any = undefined;
        if (canPublicCache) {
            const varyValue = ensureVary(effectiveVary, ["Host"]);
            if (hasExplicitHeaders) {
                const filtered = headerEntries.filter(([key]) => key.toLowerCase() !== "vary");
                filtered.push(["Vary", varyValue]);
                sanitizedHeaders = Array.isArray(rawHeaders)
                    ? filtered.flatMap(([key, value]) => [key, value])
                    : Object.fromEntries(filtered);
            } else {
                res.setHeader("Vary", varyValue);
            }
        } else {
            res.setHeader("Cache-Control", "private, no-store");
            for (const key of res.getHeaderNames()) {
                if (isCdnCacheHeader(key)) res.removeHeader(key);
            }
            if (hasExplicitHeaders) {
                const filtered = headerEntries.filter(([key]) => {
                    const lower = key.toLowerCase();
                    return lower !== "cache-control" && !isCdnCacheHeader(lower);
                });
                filtered.push(["Cache-Control", "private, no-store"]);
                sanitizedHeaders = Array.isArray(rawHeaders)
                    ? filtered.flatMap(([key, value]) => [key, value])
                    : Object.fromEntries(filtered);
            }
        }
        if (statusMessage !== undefined) {
            return sanitizedHeaders !== undefined
                ? (originalWriteHead as any)(statusCode, statusMessage, sanitizedHeaders)
                : (originalWriteHead as any)(statusCode, statusMessage);
        }
        return sanitizedHeaders !== undefined
            ? (originalWriteHead as any)(statusCode, sanitizedHeaders)
            : (originalWriteHead as any)(statusCode);
    }) as typeof res.writeHead;
}
const privatePlatformCookie = (name: string) =>
    name.startsWith("__Host-mosaic-") || name.startsWith("_mosaic_site_") ||
    name === "mosaic_admin_session" ||
    name.startsWith("mosaic_embed_") ||
    name === "clientRefreshToken" ||
    name === "authPendingLink";
const cookieName = (value: string) => value.split("=", 1)[0].trim();
const allowResponseCookie = (plane: string, value: string, mappedPortal = false) => {
    const name = cookieName(value);
    if (mappedPortal && /;\s*domain\s*=/i.test(value)) return false;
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
function productRequest(req: IncomingMessage, origin: string, names: string[]) {
    const cookies = (req.headers.cookie ?? "").split(";").map(part => part.trim())
        .filter(part => part.includes("=") && names.includes(cookieName(part)));
    anonymousPortalRequest(req);
    if (cookies.length) req.headers.cookie = cookies.join("; ");
    else delete req.headers.cookie;
    const url = new URL(origin);
    req.headers["x-forwarded-host"] = url.host;
    req.headers["x-forwarded-proto"] = url.protocol.slice(0, -1);
}

type GatewayUpgradeRoute = {
    productCookies?: string[];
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
    anonymous?: boolean;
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
    if (route.anonymous) {
        delete headers.authorization;
        delete headers["proxy-authorization"];
    }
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
                if (route.anonymous) continue;
                for (const cookie of Array.isArray(value) ? value : value ? [value] : []) {
                    if (allowResponseCookie(route.plane, cookie, Boolean(route.portal)) && (!route.productCookies || route.productCookies.includes(cookieName(cookie)))) lines.push(`Set-Cookie: ${cookie}`);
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
        const origin = takePortalOrigin(req);
        if (origin === false) {
            socket.on("error", () => {});
            socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
            return;
        }
        if (req.url?.split("?", 1)[0] === "/socket.io/") {
            if (origin) {
                socket.on("error", () => {});
                socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
            }
            return;
        }
        socket.on("error", () => {});
        (socket as any).setTimeout?.(0);
        Logger.log(JSON.stringify({ component: "gateway", event: "upgrade", path: req.url }), "Gateway");
        void (async () => {
            try {
                if (origin) {
                    const mapped = await gatewayService.resolvePortal(origin, req.url ?? "/", req.method ?? "GET");
                    if (mapped.kind !== "proxy") {
                        socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
                        return;
                    }
                    if (!mapped.route.allowUpgrade) {
                        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
                        return;
                    }
                    const originHeader = req.headers.origin;
                    if (Array.isArray(originHeader) ||
                        (originHeader !== undefined
                            ? parseExactOrigin(originHeader) !== origin
                            : origin.startsWith("https://"))) {
                        socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
                        return;
                    }
                    if (mapped.route.productCookies) productRequest(req, origin, mapped.route.productCookies);
                    else if (mapped.anonymous) anonymousPortalRequest(req, mapped.route.allowLocaleCookie !== false);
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
            if (route.anonymous) {
                proxyReq.removeHeader("Authorization");
                proxyReq.removeHeader("Proxy-Authorization");
            }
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
            if (route.pageMount) proxyReq.setHeader(MOSAIC_PAGE_MOUNT_HEADER, JSON.stringify(route.pageMount));
        },
        onProxyRes: (proxyRes, req, res) => {
            const route: GatewayRouteMatch | undefined = (req as any).__mosaicGatewayRoute;
            const requestId = route?.requestId;
            const cookies = proxyRes.headers["set-cookie"];
            const hadUpstreamSetCookie = Boolean(cookies && (Array.isArray(cookies) ? cookies.length : true));
            if (cookies) {
                const allowed = route && !route.anonymous
                    ? cookies.filter(value => allowResponseCookie(route.plane, value, Boolean(route.portal)) &&
                        (!route.productCookies || route.productCookies.includes(cookieName(value))))
                    : [];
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
            if (route?.portal) {
                const method = (req.method ?? "GET").toUpperCase();
                const canPublicCache = Boolean(
                    route.publicCache &&
                    !req.headers.cookie &&
                    (method === "GET" || method === "HEAD") &&
                    CACHEABLE_PORTAL_STATUSES.has(status) &&
                    !hadUpstreamSetCookie &&
                    !proxyRes.headers["set-cookie"] &&
                    !res.getHeader("set-cookie") &&
                    isPublicCacheControl(proxyRes.headers["cache-control"]),
                );
                if (canPublicCache) {
                    proxyRes.headers.vary = ensureVary(
                        proxyRes.headers.vary ?? res.getHeader("vary"),
                        route.allowLocaleCookie ? ["Host", "Accept-Language"] : ["Host"],
                    );
                } else {
                    proxyRes.headers["cache-control"] = "private, no-store";
                    for (const key of Object.keys(proxyRes.headers)) {
                        if (isCdnCacheHeader(key)) delete proxyRes.headers[key];
                    }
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
                    res.setHeader("Cache-Control", "private, no-store");
                    anonymousPortalRequest(req, authorized.allowLocaleCookie === true);
                    authorized.anonymous = authorized.anonymous === true;
                    authorized.publicCache = false;
                    authorized.portal = { origin: portalOrigin, prefix: "", originalPrefix: "" };
                    (req as any).__mosaicGatewayRoute = authorized;
                    return gatewayProxy(req, res, next);
                }
                const mapped = await gatewayService.resolvePortal(
                    portalOrigin, req.originalUrl, req.method, headerValue(req.headers["x-request-id"]), headerValue(req.headers.traceparent),
                );
                if (mapped.kind === "error") {
                    res.setHeader("Cache-Control", "private, no-store");
                    return res.status(mapped.status).json({
                        code: mapped.status,
                        msg: mapped.status === 503 ? "Portal route unavailable" : "Portal route not found",
                    });
                }
                if (mapped.kind === "redirect") {
                    res.setHeader("Cache-Control", "private, no-store");
                    return res.redirect(mapped.status, mapped.location);
                }
                if (mapped.kind === "core") {
                    anonymousPortalRequest(req, mapped.allowLocaleCookie);
                    res.setHeader("Cache-Control", "private, no-store");
                    applyCorePortalCachePolicy(req, res, mapped.publicCache);
                    req.headers[PORTAL_ORIGIN_HEADER] = portalOrigin;
                    req.url = mapped.path;
                    return next();
                }
                if (!mapped.route.publicCache) res.setHeader("Cache-Control", "private, no-store");
                if (mapped.route.productCookies) productRequest(req, portalOrigin, mapped.route.productCookies);
                else if (!mapped.route.protocolDelegation) await sites?.page(req, res, mapped.route, portalOrigin, gatewayService);
                if (mapped.anonymous) anonymousPortalRequest(req, mapped.route.allowLocaleCookie !== false);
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
