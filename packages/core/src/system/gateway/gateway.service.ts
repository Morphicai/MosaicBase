import { Injectable } from "@nestjs/common";
import { createHmac, randomUUID } from "node:crypto";
import { isInternalAppPath, isPrivateApplicationDiscoveryPath, matchShellReservedRoute, portalPathSuffix, type MosaicPageMount } from "@mosaic-base/common";
import { pageMountContract, PortalDomainService } from "../service-ops/portal-domain.service";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { ServiceTokenService, deriveServiceSecret } from "../auth/service-token.service";
import { isGatewayScope } from "./gateway-scope";

export type GatewayPlane = "page" | "publicApi" | "admin" | "internal";

export interface GatewayRouteMatch {
    plane: GatewayPlane;
    scope: string;
    serviceKey: string;
    baseUrl: string;
    targetBasePath: string;
    localPath: string;
    requestId: string;
    traceparent: string;
    context: string;
    signature: string;
    /** pattern 匹配行的对外根(如 /blog);Location 回写用它替代 scope 前缀 */
    externalPrefix?: string;
    portal?: { origin: string; prefix: string; originalPrefix: string; zoneKey?: string; upstreamPrefix?: string; sessionRealm?: string };
    pageMount?: MosaicPageMount;
    mappedPage?: { zoneRoot: string; resolvePath: (url: string, method: string) => string | null };
    anonymous?: boolean;
    productCookies?: string[];
    allowLocaleCookie?: boolean;
    allowUpgrade?: boolean;
    publicCache?: boolean;
    protocolDelegation?: boolean;
}

export interface GatewayRouteUnavailable {
    kind: "unavailable";
    plane: GatewayPlane;
    scope: string;
    requestId: string;
    traceparent?: string;
    reason: "unknown-scope" | "disabled" | "target-unavailable" | "forbidden";
}

export type GatewayResolution = GatewayRouteMatch | GatewayRouteUnavailable | null;

export interface GatewayContext {
    plane: GatewayPlane;
    scope: string;
    audience: string;
    requestId: string;
    traceparent?: string;
    issuedAt: number;
}

export interface GatewayRequestSource {
    authorization?: string;
    internalSecret?: string;
    loopback?: boolean;
}

/**
 * Gateway 的纯策略层：只解析入口与 scope，并从服务目录解析 target。
 * 不注入任何业务模块；具体 localPath 是否存在由目标服务自己的 Router 决定。
 */
@Injectable()
export class GatewayService {
    constructor(
        private readonly registry: ServiceRegistryService,
        private readonly serviceTokens?: ServiceTokenService,
        private readonly portalDomains?: PortalDomainService,
    ) {}

    async resolve(
        pathname: string,
        requestId?: string,
        traceparent?: string,
        source?: GatewayRequestSource,
    ): Promise<GatewayResolution> {
        const parsed = this.parse(pathname);
        const queryIndex = pathname.indexOf("?");
        const pathOnly = queryIndex === -1 ? pathname : pathname.slice(0, queryIndex);
        const query = queryIndex === -1 ? "" : pathname.slice(queryIndex);
        if (isInternalAppPath(pathOnly)) return {
            kind: "unavailable", plane: "page", scope: "zone", requestId: randomUUID(), reason: "unknown-scope",
        };
        // Legacy platform-owned v1 reads can still use the authenticated internal plane.
        // V2 discovery goes directly to its registered origin: it never needs this exception.
        const isInternalManifestRead = parsed?.plane === "internal" && parsed.localPath === "/.well-known/mosaic-manifest" &&
            Boolean(process.env.MOSAIC_INTERNAL_CALL_SECRET && source?.internalSecret === process.env.MOSAIC_INTERNAL_CALL_SECRET);
        if (isPrivateApplicationDiscoveryPath(pathOnly) && !isInternalManifestRead) return {
            kind: "unavailable", plane: parsed?.plane ?? "page", scope: parsed?.scope ?? "zone",
            requestId: randomUUID(), reason: "unknown-scope",
        };
        // 页面命名空间先走 pathPattern 裁决(spec: c-end-page-namespace)——注册表
        // 自行判定,不信任 Portal 门面;`/:locale/…` 这类首段非 scope 的路径只有这里能命中。
        const reservedEntrypoint = matchShellReservedRoute(pathOnly);
        if (!reservedEntrypoint && (!parsed || parsed.plane === "page")) {
            const zone = await this.registry.matchZonePage(pathOnly);
            if (zone === "disabled") {
                return {
                    kind: "unavailable",
                    plane: "page",
                    scope: "zone",
                    requestId: requestId && /^[A-Za-z0-9._:-]{1,128}$/.test(requestId) ? requestId : randomUUID(),
                    reason: "disabled",
                };
            }
            if (zone) {
                const route = this.pageRoute(zone, query, requestId, traceparent);
                const origin = this.portalDomains?.primaryOrigin();
                if (origin && !zone.viaAsset) route.pageMount = {
                    kind: "mount", origin, prefix: zone.mountRoot || "/", zoneKey: zone.key, contract: zone.contract,
                };
                return route;
            }
        }
        if (!parsed || (parsed.plane === "page" && reservedEntrypoint)) return null;

        const target = await this.registry.resolveGatewayTarget(parsed.scope, parsed.plane);
        const resolvedRequestId = requestId && /^[A-Za-z0-9._:-]{1,128}$/.test(requestId) ? requestId : randomUUID();
        const resolvedTraceparent = isTraceparent(traceparent) ? traceparent! : makeTraceparent();
        if (!target) {
            // 页面入口不能拦截 /login、/_next 等平台页面；但一个已经在目录中登记的
            // scope 一旦停用/目标不可达，必须 fail-closed，不能悄悄落到管理 UI。
            // 三类带前缀的入口则天然是 Gateway 候选，未知 scope 也直接 404。
            const known = await this.registry.hasGatewayScope(parsed.scope, parsed.plane);
            if (known || parsed.plane !== "page") {
                return {
                    kind: "unavailable",
                    plane: parsed.plane,
                    scope: parsed.scope,
                    requestId: resolvedRequestId,
                    reason: known ? "disabled" : "unknown-scope",
                };
            }
            return null;
        }

        // Internal Plane 不能只靠 URL 前缀区分：公开请求也能直接构造
        // `/internal/{scope}`。入口必须先证明自己是平台内部探测或已登记服务，
        // 再由目标服务继续校验 grant；开发环境的 loopback 仅保留本地调试便利。
        if (parsed.plane === "internal" && !this.isInternalSourceAllowed(target.serviceKey, source)) {
            return {
                kind: "unavailable",
                plane: parsed.plane,
                scope: parsed.scope,
                requestId: resolvedRequestId,
                traceparent: resolvedTraceparent,
                reason: "forbidden",
            };
        }

        const context: GatewayContext = {
            plane: parsed.plane,
            scope: parsed.scope,
            audience: target.serviceKey,
            requestId: resolvedRequestId,
            traceparent: resolvedTraceparent,
            issuedAt: Math.floor(Date.now() / 1000),
        };
        const encoded = Buffer.from(JSON.stringify(context), "utf8").toString("base64url");
        return {
            plane: parsed.plane,
            scope: parsed.scope,
            serviceKey: target.serviceKey,
            baseUrl: target.baseUrl,
            targetBasePath: target.basePath,
            localPath: `${joinPath(target.basePath, parsed.localPath, target.entryType)}${parsed.query}`,
            requestId: resolvedRequestId,
            traceparent: resolvedTraceparent,
            context: encoded,
            signature: createHmac("sha256", this.contextSecret(target.serviceKey)).update(encoded).digest("base64url"),
        };
    }

    async resolvePortal(origin: string, url: string, method: string, requestId?: string, traceparent?: string) {
        if (!this.portalDomains) return { kind: "error" as const, status: 503 };
        const normalizedMethod = (method || "GET").toUpperCase();
        const readable = normalizedMethod === "GET" || normalizedMethod === "HEAD";
        const choice = await this.portalDomains.route(origin, url, normalizedMethod);
        if (choice.kind === "zone") {
            const route = this.pageRoute(choice.route, choice.search, requestId, traceparent);
            const prefix = choice.mount.preservePath ? choice.route.mountRoot : choice.mount.path;
            route.externalPrefix = prefix === "/" ? "" : prefix;
            const suffix = portalPathSuffix(choice.originalPrefix || "/", choice.route.mountRoot || "/") || "/";
            route.portal = { origin, prefix, originalPrefix: choice.originalPrefix, zoneKey: choice.mount.zoneKey,
                upstreamPrefix: joinPath(choice.route.basePath, suffix, choice.route.entryType) };
            route.productCookies = choice.productCookies;
            route.anonymous = !choice.productCookies;
            route.allowLocaleCookie = choice.capabilities.includes("locale") && choice.mount.kind !== "asset";
            route.allowUpgrade = choice.capabilities.includes("upgrade") && choice.mount.kind !== "asset";
            route.publicCache = choice.capabilities.includes("cache") && readable &&
                (!choice.hasIdentity || choice.mount.kind === "asset");
            if (choice.mount.kind === "page") {
                route.pageMount = { kind: "mount", origin, prefix: choice.mount.path,
                    zoneKey: choice.mount.zoneKey, contract: pageMountContract(choice.mount) };
                route.mappedPage = {
                    zoneRoot: choice.route.mountRoot,
                    resolvePath: (url, method) => {
                        const next = choice.follow(url, method);
                        return next && joinPath(next.route.basePath, next.route.rest, next.route.entryType) + next.search;
                    },
                };
            }
            return { kind: "proxy" as const, route, anonymous: route.anonymous };
        }
        if (choice.kind === "site") {
            const siteUrl = process.env.MOSAIC_SITE_URL;
            if (!siteUrl) return { kind: "error" as const, status: 503 };
            const route = this.pageRoute({
                scope: "site", mountRoot: "", serviceKey: "mosaic-default-site", baseUrl: siteUrl,
                basePath: "", rest: url, entryType: "zone",
            }, "", requestId, traceparent);
            route.portal = { origin, prefix: "", originalPrefix: "" };
            route.anonymous = true;
            route.pageMount = { kind: "site", origin };
            route.allowLocaleCookie = choice.capabilities.includes("locale");
            route.allowUpgrade = choice.capabilities.includes("upgrade");
            route.publicCache = choice.capabilities.includes("cache") && readable && !choice.hasIdentity;
            return { kind: "proxy" as const, route, anonymous: true };
        }
        if (choice.kind === "publicApi") {
            const route = await this.resolve(url, requestId, traceparent);
            if (!route || "kind" in route || route.plane !== "publicApi" || (choice.scope && route.scope !== choice.scope))
                return { kind: "error" as const, status: 404 };
            route.portal = { origin, prefix: "", originalPrefix: "" };
            route.anonymous = true;
            route.allowLocaleCookie = false;
            route.allowUpgrade = false;
            route.publicCache = false;
            return { kind: "proxy" as const, route, anonymous: true };
        }
        if (choice.kind === "protocolDelegation") {
            const route = this.pageRoute(choice.route, choice.search, requestId, traceparent);
            const prefix = choice.prefix;
            route.externalPrefix = prefix === "/" ? "" : prefix;
            route.portal = { origin, prefix, originalPrefix: choice.originalPrefix, zoneKey: choice.delegation.zoneKey };
            route.anonymous = true;
            route.allowLocaleCookie = choice.capabilities.includes("locale");
            route.allowUpgrade = false;
            route.publicCache = false;
            route.protocolDelegation = true;
            route.mappedPage = {
                zoneRoot: choice.route.mountRoot,
                resolvePath: (nextUrl, followMethod) => {
                    const next = choice.follow(nextUrl, followMethod);
                    return next && joinPath(next.route.basePath, next.route.rest, next.route.entryType) + next.search;
                },
            };
            return { kind: "proxy" as const, route, anonymous: true };
        }
        if (choice.kind === "core") {
            const localeCorePath = choice.path.startsWith("/api/public/locale") || choice.path.startsWith("/api/i18n/portal");
            return {
                kind: "core" as const,
                path: choice.path,
                allowLocaleCookie: choice.capabilities.includes("locale") && localeCorePath,
                publicCache: choice.capabilities.includes("cache") && readable && !localeCorePath,
            };
        }
        return choice;
    }

    private pageRoute(zone: {
        scope: string | null; mountRoot: string; serviceKey: string; baseUrl: string; basePath: string;
        rest: string; entryType: "none" | "embed" | "zone";
    }, query: string, requestId?: string, traceparent?: string): GatewayRouteMatch {
        const resolvedRequestId = requestId && /^[A-Za-z0-9._:-]{1,128}$/.test(requestId) ? requestId : randomUUID();
        const resolvedTraceparent = isTraceparent(traceparent) ? traceparent! : makeTraceparent();
        // A nested or underscored logical root is not a valid Gateway context scope.
        const root = zone.mountRoot.slice(1);
        const scope = zone.scope || (/^[a-z][a-z0-9-]{0,49}$/.test(root) ? root : "zone");
        const context: GatewayContext = {
            plane: "page", scope, audience: zone.serviceKey, requestId: resolvedRequestId,
            traceparent: resolvedTraceparent, issuedAt: Math.floor(Date.now() / 1000),
        };
        const encoded = Buffer.from(JSON.stringify(context), "utf8").toString("base64url");
        return {
            plane: "page", scope, serviceKey: zone.serviceKey, baseUrl: zone.baseUrl, targetBasePath: zone.basePath,
            localPath: joinPath(zone.basePath, zone.rest, zone.entryType) + query,
            requestId: resolvedRequestId, traceparent: resolvedTraceparent, context: encoded,
            signature: createHmac("sha256", this.contextSecret(zone.serviceKey)).update(encoded).digest("base64url"),
            externalPrefix: zone.mountRoot,
        };
    }

    parse(pathname: string): { plane: GatewayPlane; scope: string; localPath: string; query: string } | null {
        const queryIndex = pathname.indexOf("?");
        const rawPath = queryIndex === -1 ? pathname : pathname.slice(0, queryIndex);
        const query = queryIndex === -1 ? "" : pathname.slice(queryIndex);
        if (
            !rawPath.startsWith("/") ||
            rawPath.includes("\\") ||
            rawPath.includes("\0") ||
            /%(?:2f|5c|00|2e)/i.test(rawPath)
        ) return null;
        const normalized = rawPath.replace(/\/+/g, "/");
        if (normalized.split("/").some((segment) => segment === "." || segment === "..")) return null;
        const prefixed = [
            ["/api/", "publicApi"],
            ["/admin/", "admin"],
            ["/internal/", "internal"],
        ] as const;
        for (const [prefix, plane] of prefixed) {
            if (!normalized.startsWith(prefix)) continue;
            const rest = normalized.slice(prefix.length);
            const slash = rest.indexOf("/");
            const scope = slash === -1 ? rest : rest.slice(0, slash);
            const localPath = slash === -1 ? "/" : rest.slice(slash) || "/";
            if (!isScope(scope)) return null;
            return { plane, scope, localPath, query };
        }

        // 页面入口没有 /api、/admin、/internal 前缀；仅已登记 page target 的 scope 会命中。
        const rest = normalized.replace(/^\//, "");
        const slash = rest.indexOf("/");
        const scope = slash === -1 ? rest : rest.slice(0, slash);
        if (!isScope(scope)) return null;
        return { plane: "page", scope, localPath: slash === -1 ? "/" : rest.slice(slash) || "/", query };
    }

    bindSite(route: GatewayRouteMatch, site: object) {
        const context = JSON.parse(Buffer.from(route.context, "base64url").toString());
        route.context = Buffer.from(JSON.stringify({ ...context, site })).toString("base64url");
        route.signature = createHmac("sha256", this.contextSecret(route.serviceKey)).update(route.context).digest("base64url");
    }

    private contextSecret(serviceKey: string): string {
        const secret = process.env.GATEWAY_CONTEXT_SECRET || process.env.SERVICE_TOKEN_SECRET;
        if (!secret) throw new Error("GATEWAY_CONTEXT_SECRET 或 SERVICE_TOKEN_SECRET 未配置");
        // 目标服务只拿自己的派生密钥，因此即使单个服务泄露，也不能伪造
        // 其它 target 的 Gateway context。
        return deriveServiceSecret(secret, serviceKey);
    }

    private isInternalSourceAllowed(serviceKey: string, source?: GatewayRequestSource): boolean {
        const shared = process.env.MOSAIC_INTERNAL_CALL_SECRET;
        if (shared && source?.internalSecret === shared) return true;
        if (process.env.NODE_ENV !== "production" && source?.loopback) return true;
        if (!source?.authorization || !this.serviceTokens) return false;
        try {
            return Boolean(this.serviceTokens.verify(source.authorization, serviceKey));
        } catch {
            return false;
        }
    }
}

function isTraceparent(value?: string): boolean {
    return Boolean(value && /^00-[0-9a-f]{32}-[0-9a-f]{16}-0[1-9a-f]$/i.test(value));
}

function makeTraceparent(): string {
    const traceId = randomUUID().replace(/-/g, "").slice(0, 32);
    const spanId = randomUUID().replace(/-/g, "").slice(0, 16);
    return `00-${traceId}-${spanId}-01`;
}

const isScope = isGatewayScope;

function joinPath(basePath: string, localPath: string, entryType?: "none" | "embed" | "zone"): string {
    const base = basePath.replace(/\/+$/, "");
    if (localPath === "/") {
        // Next zone 的 basePath 规范入口是不带尾斜线的；Express 静态目录则
        // 需要尾斜线才能直接命中 index.html，避免 Gateway 自己制造重定向环。
        if (!base) return "/";
        return entryType === "zone" ? base : `${base}/`;
    }
    const path = localPath.startsWith("/") ? localPath : `/${localPath}`;
    return `${base}${path}` || "/";
}
