import { rebasePortalPath } from "@mosaic-base/common";
import type { GatewayRouteMatch } from "./gateway.service";

export const pageRedirectStatuses = new Set([301, 302, 303, 307, 308]);

export function mappedPageLocation(
    route: GatewayRouteMatch,
    requestPath: string,
    method: string,
    status: number,
    location: string,
): string | null {
    const { mappedPage, portal } = route;
    if (!mappedPage || !portal || /[\\\x00-\x1f\x7f]/.test(location)) return null;
    location = location.trim();
    if (!location || location.startsWith("//")) return null;
    let upstream: URL, target: URL;
    try {
        upstream = new URL(route.baseUrl);
        target = new URL(location, upstream.origin + requestPath);
    } catch {
        return null;
    }
    if (!["http:", "https:"].includes(target.protocol) || target.username || target.password) return null;
    if (target.origin !== upstream.origin && target.origin !== portal.origin) {
        const upstreamHost = upstream.hostname.replace(/\.$/, "");
        return /^https?:\/\//i.test(location) && target.hostname.replace(/\.$/, "") !== upstreamHost ? location : null;
    }

    const followMethod = status === 201 || (status === 301 || status === 302) && method === "POST" ||
        status === 303 && method !== "GET" && method !== "HEAD" ? "GET" : method;
    // URL.search and URL.hash omit an explicitly empty query or fragment.
    const reference = target.href.slice(target.origin.length);
    const fragmentIndex = reference.indexOf("#");
    const path = fragmentIndex < 0 ? reference : reference.slice(0, fragmentIndex);
    const fragment = fragmentIndex < 0 ? "" : reference.slice(fragmentIndex);
    const upstreamPrefix = upstream.pathname.replace(/\/+$/, "");

    let publicPath = path;
    let upstreamPath: string | null = null;
    if (target.origin === upstream.origin) {
        upstreamPath = path;
        const upstreamBase = upstreamPrefix + route.targetBasePath.replace(/\/+$/, "");
        const zonePath = rebasePortalPath(path, upstreamBase, mappedPage.zoneRoot);
        const rebased = zonePath && rebasePortalPath(zonePath, portal.originalPrefix, portal.prefix);
        if (!rebased) return null;
        publicPath = rebased;
    }
    const next = mappedPage.resolvePath(publicPath, followMethod);
    if (!next) return null;
    const followedPath = upstreamPrefix + next;
    if (upstreamPath !== null && followedPath !== upstreamPath ||
        status !== 201 && followedPath === requestPath && followMethod === method) return null;
    return publicPath + fragment;
}
