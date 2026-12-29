import type { SiteIdentityRegistration } from "./portal-site-identity";
import { BadRequestException } from "@nestjs/common";
import {
    compareRouteSpecificity, joinPortalPath, matchRoutePattern, matchShellReservedRoute,
    normalizePortalOrigin, parseRoutePattern, portalPathSuffix, rebasePortalPath,
} from "@mosaic-base/common";

export const portalCapabilities = ["assets", "site", "locale", "discovery", "cache", "upgrade"] as const;
export type PortalCapability = typeof portalCapabilities[number];

export type PortalMappingInput = {
    kind: "page" | "asset";
    path: string;
    zoneKey: string;
    targetPrefix?: string;
    preservePath?: boolean;
    companion?: boolean;
    preferred?: boolean;
    enabled?: boolean;
};

export type PortalMount = PortalMappingInput & { pattern: string; contract: string };
export type PortalAlias = {
    path: string;
    exact: boolean;
    origin: string;
    destination: string;
    query: string[];
    permanent: boolean;
};
export type PortalDomainConfiguration = {
    origin: string;
    enabled: boolean;
    capabilities: PortalCapability[];
    defaultApp: PortalMount | null;
    identity?: SiteIdentityRegistration;
    mounts: PortalMount[];
    aliases: PortalAlias[];
    protectedPaths: string[];
    publicReads: string[];
};

export type PortalRequestPath = { path: string; search: string; reserved: string | null };

function isPublicFilePath(path: string) {
    return /^\/api\/proxy\/file\/(?:[A-Za-z0-9_.!~*'()-]|%[A-Fa-f\d]{2})+$/.test(path);
}

export function portalRequestPath(raw: string): PortalRequestPath | null {
    const index = raw.indexOf("?");
    const path = index === -1 ? raw : raw.slice(0, index);
    const search = index === -1 ? "" : raw.slice(index);
    if (!path.startsWith("/") || path.includes("//") || /[\\\x00-\x20\x7f#]/.test(path) ||
        /(?:^|\/)\.{1,2}(?:\/|$)/.test(path)) return null;
    // The existing file controller decodes opaque catalog keys once. Keep path
    // encoding rules for pages and other endpoints, including private media routes.
    if (!isPublicFilePath(path) && (/%(?:2f|5c|00|2e|25)/i.test(path) ||
        [...path.matchAll(/%([a-f\d]{2})/ig)].some(match => /[a-z\d_-]/i.test(String.fromCharCode(parseInt(match[1], 16))))))
        return null;
    try {
        return { path, search, reserved: matchShellReservedRoute(decodeURIComponent(path)) };
    } catch { return null; }
}

export function configuredPortalOrigin(value: unknown): string {
    const origin = normalizePortalOrigin(value);
    if (!origin) throw new BadRequestException("PORTAL_ORIGIN_INVALID");
    return origin;
}

export function portalStaticPath(value: unknown): string {
    const pattern = typeof value === "string" && parseRoutePattern(value);
    if (!pattern || pattern.segments.some(segment => segment.kind !== "static") ||
        matchShellReservedRoute(pattern.raw)) throw new BadRequestException("PORTAL_PATH_INVALID");
    return pattern.raw;
}

export function portalInput(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("PORTAL_CONFIGURATION_INVALID");
    return value as Record<string, unknown>;
}

export function portalArray(value: unknown): unknown[] {
    if (value === undefined) return [];
    if (!Array.isArray(value) || value.length > 50) throw new BadRequestException("PORTAL_RULES_INVALID");
    return value;
}

export function portalMapping(value: unknown): PortalMappingInput {
    const item = portalInput(value);
    if (item.kind !== "page" && item.kind !== "asset" ||
        typeof item.zoneKey !== "string" || !/^[a-z][a-z\d-]{0,49}$/.test(item.zoneKey)) {
        throw new BadRequestException("PORTAL_ZONE_INVALID");
    }
    if (item.preservePath === true && item.targetPrefix !== undefined || item.companion === true && item.kind !== "asset") {
        throw new BadRequestException("PORTAL_ZONE_PATH_INVALID");
    }
    return {
        kind: item.kind,
        path: portalStaticPath(item.path),
        zoneKey: item.zoneKey,
        targetPrefix: item.targetPrefix === undefined ? undefined : portalStaticPath(item.targetPrefix),
        preservePath: item.preservePath === true,
        companion: item.companion === true,
        ...(item.preferred === true && { preferred: true }),
        enabled: item.enabled !== false,
    };
}

export function portalAlias(value: unknown): PortalAlias {
    const item = portalInput(value);
    const query = portalArray(item.query);
    if (!query.every((key): key is string => typeof key === "string" && /^[a-zA-Z][a-zA-Z\d_-]{0,49}$/.test(key))) {
        throw new BadRequestException("PORTAL_ALIAS_QUERY_INVALID");
    }
    return {
        path: portalStaticPath(item.path),
        exact: item.exact === true,
        origin: configuredPortalOrigin(item.origin),
        destination: portalStaticPath(item.destination),
        query: [...new Set(query)],
        permanent: item.permanent === true,
    };
}

export function portalPrefixPattern(path: string) {
    return (path === "/" ? "" : path) + "/*";
}

export function isPortalIndexable(path: string) {
    return !matchShellReservedRoute(path) &&
        !/(?:^|\/)(?:preview|draft|debug-login|api-test|api-examples|business-demo|auth-modal-demo|design-system-demo|examples)(?:\/|$)/.test(path);
}

export function portalMountFor(mounts: PortalMount[], path: string): PortalMount | null {
    const candidates = mounts.flatMap(mount => {
        const pattern = parseRoutePattern(mount.pattern);
        return pattern && matchRoutePattern(pattern, path) ? [{ mount, pattern }] : [];
    });
    candidates.sort((a, b) => compareRouteSpecificity(b.pattern, a.pattern));
    return candidates[0]?.mount ?? null;
}

export function portalOriginalPath(mount: PortalMount, path: string): string | null {
    if (mount.preservePath) return path;
    return rebasePortalPath(path, mount.path, mount.targetPrefix ?? "/");
}

export function portalAliasFor(config: PortalDomainConfiguration, request: PortalRequestPath, method: string) {
    if (method !== "GET" && method !== "HEAD" || config.protectedPaths.some(path => portalPathSuffix(request.path, path) !== null)) return null;
    const params = new URLSearchParams(request.search);
    const choice = config.aliases.filter(rule => rule.exact ? request.path === rule.path : portalPathSuffix(request.path, rule.path) !== null)
        .sort((a, b) => b.path.length - a.path.length || Number(b.exact) - Number(a.exact))[0];
    // An unapproved query can be a return flow. Keep it on the original application route.
    if (!choice || [...params.keys()].some(key => !choice.query.includes(key))) return null;
    const path = joinPortalPath(choice.destination, choice.exact ? "" : portalPathSuffix(request.path, choice.path)!);
    return { rule: choice, path, search: request.search };
}

export function portalPlatformRoute(config: PortalDomainConfiguration, request: PortalRequestPath, method: string) {
    const { path, reserved, search } = request;
    const readable = method === "GET" || method === "HEAD";
    const enabled = (capability: PortalCapability) => config.capabilities.includes(capability);
    if (reserved === "/mf" && readable && enabled("assets") && /^\/mf\/[a-f0-9]{64}\//.test(path))
        return { kind: "core" as const, path: "/_mosaic/mf/asset/browser" + path.slice(3) };
    if (readable && enabled("assets") && isPublicFilePath(path))
        return { kind: "core" as const, path: path + search };
    if (reserved === "/.well-known/mosaic/apps" && readable && enabled("discovery")) {
        const app = /^\/\.well-known\/mosaic\/apps\/([a-z][a-z0-9-]{0,49})\.json$/.exec(path)?.[1];
        if (app) return { kind: "core" as const, path: "/api/public/apps/" + app };
    }
    if (enabled("assets") && readable && path === "/api/public/mf/registry" ||
        enabled("site") && readable && ["/api/public/site-navigation", "/api/public/site-links", "/api/public/site", "/api/public/site/menu", "/api/site/public", "/api/site/public/menu"].includes(path) ||
        enabled("locale") && ((readable || method === "PUT") && path === "/api/public/locale" || readable && path === "/api/i18n/portal")) {
        return { kind: "core" as const, path: path + search };
    }
    if (readable && config.publicReads.includes(path)) {
        return { kind: "publicApi" as const };
    }
    return null;
}
