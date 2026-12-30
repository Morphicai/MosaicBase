import { MOSAIC_PAGE_MOUNT_HEADER, parseMosaicPageMount, normalizePortalOrigin, rebasePortalPath, PORTAL_MOUNT_HEADER, PORTAL_ORIGIN_HEADER, PORTAL_ZONE_HEADER, PORTAL_UPSTREAM_HEADER, PORTAL_SESSION_REALM_HEADER } from "@mosaic-base/common";

export function readPortalMount(headers: Pick<Headers, "get">) {
    const origin = normalizePortalOrigin(headers.get(PORTAL_ORIGIN_HEADER));
    if (!origin) return null;
    const prefix = headers.get(PORTAL_MOUNT_HEADER) ?? "/";
    const original = headers.get(PORTAL_ZONE_HEADER) ?? "/";
    const upstream = headers.get(PORTAL_UPSTREAM_HEADER) || original || "/";
    const sessionRealm = headers.get(PORTAL_SESSION_REALM_HEADER);
    return {
        upstream, sessionRealm,
        origin, prefix: prefix || "/", original: original || "/",
        localPath(path: string) {
            return rebasePortalPath(path, original, "/");
        },
        href(path: string, fallback = path) {
            return rebasePortalPath(path, original, prefix) ?? fallback;
        },
    };
}

/** Read per request and serialize only this public navigation context into the matching document. */
export function readMosaicPageMount(headers: Pick<Headers, "get">) {
    return parseMosaicPageMount(headers.get(MOSAIC_PAGE_MOUNT_HEADER));
}
