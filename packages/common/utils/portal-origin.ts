/** Only public pagination and language preferences may be transported between sites. */
export function isPublicLinkQuery(search: string): boolean {
    let valid = true;
    new URLSearchParams(search).forEach((value, key) => {
        if (!(key === "page" && /^\d{1,6}$/.test(value) ||
            key === "lang" && /^[a-z]{2,3}(-[a-z\d]{2,8}){0,2}$/i.test(value))) valid = false;
    });
    return valid;
}

export const PORTAL_ROUTING_SECRET_HEADER = "x-mosaic-portal-routing-secret";
export const PORTAL_ORIGIN_HEADER = "x-mosaic-portal-origin";
export const PORTAL_MOUNT_HEADER = "x-mosaic-portal-mount";
export const PORTAL_ZONE_HEADER = "x-mosaic-portal-zone-prefix";

/** Normalize an exact public HTTP origin, never a URL carrying a route or credentials. */
export function normalizePortalOrigin(input: unknown): string | null {
    if (typeof input !== "string" || input.length > 270 ||
        !/^https?:\/\/(?:[a-z\d.-]+|\[[a-f\d:]+\])(?::\d{1,5})?\/?$/i.test(input)) return null;
    try {
        const url = new URL(input);
        if (!url.hostname.startsWith("[")) {
            const hostname = url.hostname.replace(/\.$/, "");
            if (hostname.length > 253 || hostname.split(".").some(label =>
                !/^[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/.test(label))) return null;
            url.hostname = hostname;
        }
        return url.origin;
    } catch { return null; }
}

export function portalPathSuffix(path: string, prefix: string): string | null {
    if (prefix === "/") return path;
    if (path === prefix) return "";
    return path.startsWith(prefix + "/") ? path.slice(prefix.length) : null;
}

export function joinPortalPath(prefix: string, suffix: string): string {
    return (prefix === "/" ? "" : prefix) + suffix || "/";
}

/** Replace a path prefix on segment boundaries, preserving the reference's query and fragment. */
export function rebasePortalPath(reference: string, from: string, to: string): string | null {
    const separator = reference.search(/[?#]/);
    const path = separator === -1 ? reference : reference.slice(0, separator);
    if (!path.startsWith("/") || path.includes("//") || path.includes("\\")) return null;
    const source = from || "/";
    const suffix = path === source ? "" : portalPathSuffix(path, source);
    if (suffix === null) return null;
    return joinPortalPath(to || "/", suffix) + (separator === -1 ? "" : reference.slice(separator));
}

export const PORTAL_UPSTREAM_HEADER = "x-mosaic-portal-upstream-prefix";
export const PORTAL_SESSION_REALM_HEADER = "x-mosaic-portal-session-realm";
