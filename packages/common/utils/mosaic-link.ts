import { isPublicLinkQuery, normalizePortalOrigin } from "./portal-origin";
import { parseRoutePattern, matchShellReservedRoute } from "./route-pattern";

export type MosaicPageTarget =
    | { kind: "home" }
    | { kind: "entry"; name: string; path: string }
    | { kind: "current"; path: string };

const entryName = /^[a-z][a-z0-9-]{0,49}$/;

export function isMosaicPagePath(value: unknown): value is string {
    if (typeof value !== "string" || value.length > 2048 || !value.startsWith("/") ||
        /[\\\x00-\x20\x7f]/.test(value)) return false;
    const [reference, fragment, extra] = value.split("#");
    if (extra !== undefined || fragment !== undefined && !/^[a-z][a-z0-9_-]{0,99}$/i.test(fragment)) return false;
    const separator = reference.indexOf("?");
    const pathname = separator === -1 ? reference : reference.slice(0, separator);
    const search = separator === -1 ? "" : reference.slice(separator);
    const queryKeys = [...new URLSearchParams(search).keys()];
    if (queryKeys.length !== new Set(queryKeys).size) return false;
    if (pathname.includes("//") || /%(?:2f|5c|2e|25)/i.test(pathname) ||
        [...pathname.matchAll(/%([a-f0-9]{2})/ig)].some(([, code]) => /[a-z0-9_-]/i.test(String.fromCharCode(parseInt(code, 16)))) ||
        /%(?![a-f0-9]{2})/i.test(search) || !isPublicLinkQuery(search)) return false;
    try {
        const decoded = decodeURIComponent(pathname);
        return !/[\\\x00-\x20\x7f?#]/.test(decoded) &&
            !/(?:^|\/)\.{1,2}(?:\/|$)/.test(decoded) && !matchShellReservedRoute(decoded);
    } catch { return false; }
}

export function parseMosaicPageTarget(value: unknown): MosaicPageTarget | null {
    if (typeof value !== "string" || value.length > 2048 || /[\\\x00-\x20\x7f]/.test(value)) return null;
    if (value === "mosaic://" || value === "mosaic:///") return { kind: "home" };
    if (value.startsWith("/")) return isMosaicPagePath(value) ? { kind: "current", path: value } : null;
    const match = /^mosaic:\/\/([^/?#]+)(\/.*)?$/.exec(value);
    if (!match || !entryName.test(match[1])) return null;
    const path = match[2] ?? "/";
    return isMosaicPagePath(path) ? { kind: "entry", name: match[1], path } : null;
}

export const MOSAIC_PAGE_MOUNT_HEADER = "x-mosaic-page-mount";

export type MosaicPageMount =
    | { kind: "site"; origin: string }
    | { kind: "mount"; origin: string; prefix: string; zoneKey: string; contract: string };

export function parseMosaicPageMount(raw: unknown): MosaicPageMount | undefined {
    if (typeof raw !== "string" || raw.length > 1024) return;
    let value: Record<string, unknown>;
    try { value = JSON.parse(raw); } catch { return; }
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const { kind, origin, prefix, zoneKey, contract } = value;
    if (typeof origin !== "string" || normalizePortalOrigin(origin) !== origin) return;
    if (kind === "site" && Object.keys(value).length === 2) return { kind, origin };
    if (kind !== "mount" || Object.keys(value).length !== 5 ||
        typeof prefix !== "string" || matchShellReservedRoute(prefix) ||
        !parseRoutePattern(prefix)?.segments.every(segment => segment.kind === "static") ||
        typeof zoneKey !== "string" || !entryName.test(zoneKey) ||
        typeof contract !== "string" || !/^[a-f0-9]{64}$/.test(contract)) return;
    return { kind, origin, prefix, zoneKey, contract };
}

export function parseMosaicPageTargetInput(value: unknown): MosaicPageTarget | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const fields = value as Record<string, unknown>;
    const count = Object.keys(fields).length;
    if (fields.kind === "home" && count === 1) return { kind: "home" };
    if (!isMosaicPagePath(fields.path)) return null;
    if (fields.kind === "current" && count === 2) return { kind: "current", path: fields.path };
    if (fields.kind === "entry" && count === 3 && typeof fields.name === "string" && entryName.test(fields.name))
        return { kind: "entry", name: fields.name, path: fields.path };
    return null;
}
