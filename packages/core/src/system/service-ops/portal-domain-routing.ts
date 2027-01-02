import type { SiteIdentityRegistration } from "./portal-site-identity";
import { BadRequestException } from "@nestjs/common";
import {
    compareRouteSpecificity, INTERNAL_APP_ROOT, joinPortalPath, matchRoutePattern, matchShellReservedRoute,
    normalizePortalOrigin, parseRoutePattern, portalPathSuffix, rebasePortalPath,
} from "@mosaic-base/common";
import { isGatewayScope } from "../gateway/gateway-scope";

export const portalCapabilities = ["assets", "site", "locale", "discovery", "cache", "upgrade"] as const;
export type PortalCapability = typeof portalCapabilities[number];

export const portalPublicApiMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] as const;
export type PortalPublicApiMethod = typeof portalPublicApiMethods[number];

export type PortalPublicApiRule = {
    scope: string;
    path: string;
    methods: PortalPublicApiMethod[];
};

export const portalDelegatableProtocols = [
    { method: "GET", path: "/oauth/consent" },
] as const;
export type PortalProtocolDelegationMethod = typeof portalDelegatableProtocols[number]["method"];
export type PortalProtocolDelegationPath = typeof portalDelegatableProtocols[number]["path"];
export type PortalProtocolDelegationInput = {
    method: PortalProtocolDelegationMethod;
    path: PortalProtocolDelegationPath;
    zoneKey: string;
    targetPath?: string;
};
export type PortalProtocolDelegation = {
    method: PortalProtocolDelegationMethod;
    path: PortalProtocolDelegationPath;
    zoneKey: string;
    targetPath: string;
    contract: string;
};

export type PortalMappingInput = {
    kind: "page" | "asset";
    path: string;
    zoneKey: string;
    targetPrefix?: string;
    preservePath?: boolean;
    companion?: boolean;
    exact?: boolean;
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
    sharedSiteAssets?: boolean;
    productCookies?: string[];
    defaultApp: PortalMount | null;
    identity?: SiteIdentityRegistration;
    mounts: PortalMount[];
    aliases: PortalAlias[];
    protectedPaths: string[];
    publicReads: string[];
    publicApis?: PortalPublicApiRule[];
    protocolDelegations?: PortalProtocolDelegation[];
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

export function portalStaticPath(value: unknown, logical = false): string {
    const pattern = typeof value === "string" && parseRoutePattern(value);
    if (!pattern || pattern.segments.some(segment => segment.kind !== "static") ||
        !isPortalPathAllowed(pattern.raw, logical)) throw new BadRequestException("PORTAL_PATH_INVALID");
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
    if (item.exact !== undefined && typeof item.exact !== "boolean") {
        throw new BadRequestException("PORTAL_ZONE_PATH_INVALID");
    }
    if (item.exact === true && (item.preservePath === true || item.companion === true)) {
        throw new BadRequestException("PORTAL_ZONE_PATH_INVALID");
    }
    return {
        kind: item.kind,
        path: portalStaticPath(item.path),
        zoneKey: item.zoneKey,
        targetPrefix: item.targetPrefix === undefined ? undefined : portalStaticPath(item.targetPrefix, true),
        preservePath: item.preservePath === true,
        companion: item.companion === true,
        ...(item.exact === true && { exact: true }),
        ...(item.preferred === true && { preferred: true }),
        enabled: item.enabled !== false,
    };
}

type ParsedPublicApiSegment = { kind: "static"; value: string } | { kind: "param"; value: string } | { kind: "wildcard" };

function isPublicApiStaticSegment(part: string): boolean {
    if (part.length === 0 || part.length > 64) return false;
    if (part.startsWith(".") || part.endsWith(".") || part.includes("..")) return false;
    if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part)) return false;
    return /[A-Za-z0-9]/.test(part);
}

export function parsePortalPublicApiPath(raw: unknown): { raw: string; segments: ParsedPublicApiSegment[]; shape: string } | null {
    if (typeof raw !== "string" || raw.length === 0 || raw.length > 200 || !raw.startsWith("/")) return null;
    if (raw.includes("//") || /[\\\x00-\x20\x7f?#%]/.test(raw)) return null;
    if (raw === "/") return { raw, segments: [], shape: "/" };
    if (raw.endsWith("/")) return null;
    const parts = raw.slice(1).split("/");
    const segments: ParsedPublicApiSegment[] = [];
    for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i];
        if (part === "*") {
            if (i !== parts.length - 1) return null;
            segments.push({ kind: "wildcard" });
        } else if (/^:[a-z][a-zA-Z0-9_]{0,31}$/.test(part)) {
            segments.push({ kind: "param", value: part.slice(1) });
        } else if (isPublicApiStaticSegment(part)) {
            segments.push({ kind: "static", value: part });
        } else {
            return null;
        }
    }
    let params = 0;
    const shape = "/" + segments
        .map(segment => segment.kind === "static" ? segment.value : segment.kind === "param" ? `:p${(params += 1)}` : "*")
        .join("/");
    return { raw, segments, shape };
}

export function portalPublicApiRule(value: unknown): PortalPublicApiRule {
    const item = portalInput(value);
    if (Object.keys(item).some(key => key !== "scope" && key !== "path" && key !== "methods")) {
        throw new BadRequestException("PORTAL_PUBLIC_API_INVALID");
    }
    if (typeof item.scope !== "string" || !isGatewayScope(item.scope)) {
        throw new BadRequestException("PORTAL_PUBLIC_API_INVALID");
    }
    const parsedPath = parsePortalPublicApiPath(item.path);
    if (!parsedPath) throw new BadRequestException("PORTAL_PUBLIC_API_INVALID");
    if (!Array.isArray(item.methods) || !item.methods.length || item.methods.length > portalPublicApiMethods.length) {
        throw new BadRequestException("PORTAL_PUBLIC_API_INVALID");
    }
    const normalizedMethods: PortalPublicApiMethod[] = [];
    for (const method of item.methods) {
        if (typeof method !== "string") throw new BadRequestException("PORTAL_PUBLIC_API_INVALID");
        const upper = method.toUpperCase() as PortalPublicApiMethod;
        if (!portalPublicApiMethods.includes(upper)) throw new BadRequestException("PORTAL_PUBLIC_API_INVALID");
        if (!normalizedMethods.includes(upper)) normalizedMethods.push(upper);
    }
    normalizedMethods.sort((a, b) => portalPublicApiMethods.indexOf(a) - portalPublicApiMethods.indexOf(b));
    return { scope: item.scope, path: parsedPath.raw, methods: normalizedMethods };
}

export function matchPortalPublicApiRule(rule: PortalPublicApiRule, path: string, method: string): boolean {
    if (!rule.methods.includes(method as PortalPublicApiMethod)) return false;
    const parsed = parsePortalPublicApiPath(rule.path);
    if (!parsed) return false;
    if (!path.startsWith("/api/")) return false;
    const trailingSlash = path.endsWith("/");
    const parts = (trailingSlash ? path.slice(1, -1) : path.slice(1)).split("/");
    if (parts[0] !== "api" || parts[1] !== rule.scope) return false;
    const local = parts.slice(2);
    if (trailingSlash && local.length > 0) return false;
    for (let i = 0; i < parsed.segments.length; i += 1) {
        const segment = parsed.segments[i];
        if (segment.kind === "wildcard") return true;
        if (i >= local.length) return false;
        const candidate = local[i];
        if (segment.kind === "static") {
            if (candidate !== segment.value) return false;
        } else {
            if (!candidate || candidate.length > 128) return false;
            let decoded: string;
            try { decoded = decodeURIComponent(candidate); } catch { return false; }
            if (!decoded || decoded === "." || decoded === ".." || /[\\/\x00-\x20\x7f]/.test(decoded)) return false;
        }
    }
    return local.length === parsed.segments.length;
}

export function portalPublicApiFor(rules: readonly PortalPublicApiRule[], path: string, method: string): PortalPublicApiRule | null {
    return rules.find(rule => matchPortalPublicApiRule(rule, path, method)) ?? null;
}

export function portalProtocolDelegationInput(value: unknown): PortalProtocolDelegationInput {
    const item = portalInput(value);
    if (Object.keys(item).some(key => key !== "method" && key !== "path" && key !== "zoneKey" && key !== "targetPath" && key !== "contract")) {
        throw new BadRequestException("PORTAL_PROTOCOL_DELEGATION_INVALID");
    }
    if (typeof item.method !== "string" || typeof item.path !== "string" ||
        typeof item.zoneKey !== "string" || !/^[a-z][a-z\d-]{0,49}$/.test(item.zoneKey)) {
        throw new BadRequestException("PORTAL_PROTOCOL_DELEGATION_INVALID");
    }
    const method = item.method.toUpperCase();
    const allowed = portalDelegatableProtocols.find(entry => entry.method === method && entry.path === item.path);
    if (!allowed) throw new BadRequestException("PORTAL_PROTOCOL_DELEGATION_INVALID");
    if (item.targetPath !== undefined && (typeof item.targetPath !== "string" || !item.targetPath.startsWith("/"))) {
        throw new BadRequestException("PORTAL_PROTOCOL_DELEGATION_INVALID");
    }
    return {
        method: allowed.method,
        path: allowed.path,
        zoneKey: item.zoneKey,
        ...(typeof item.targetPath === "string" && { targetPath: item.targetPath }),
    };
}

export function portalProtocolDelegationFor(
    delegations: readonly PortalProtocolDelegation[],
    path: string,
    method: string,
): PortalProtocolDelegation | null {
    return delegations.find(rule =>
        rule.path === path && (rule.method === method || (rule.method === "GET" && method === "HEAD")),
    ) ?? null;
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

export function isPortalPathAllowed(path: string, logical = false) {
    const reserved = matchShellReservedRoute(path);
    return !reserved || logical && reserved === INTERNAL_APP_ROOT;
}

export function isPortalIndexable(path: string, logical = false) {
    return isPortalPathAllowed(path, logical) &&
        !/(?:^|\/)(?:preview|draft|debug-login|api-test|api-examples|business-demo|auth-modal-demo|design-system-demo|examples)(?:\/|$)/.test(path);
}

export function portalMountFor(mounts: PortalMount[], path: string): PortalMount | null {
    const candidates = mounts.flatMap(mount => {
        const pattern = parseRoutePattern(mount.pattern);
        if (!pattern) return [];
        const matched = mount.exact ? path === mount.path : matchRoutePattern(pattern, path);
        return matched ? [{ mount, pattern }] : [];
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
        return { kind: "publicApi" as const, scope: path.split("/")[2] };
    }
    const publicApi = portalPublicApiFor(config.publicApis ?? [], path, method);
    if (publicApi) {
        return { kind: "publicApi" as const, scope: publicApi.scope };
    }
    const delegation = portalProtocolDelegationFor(config.protocolDelegations ?? [], path, method);
    if (delegation) {
        return { kind: "protocolDelegation" as const, delegation };
    }
    return null;
}
