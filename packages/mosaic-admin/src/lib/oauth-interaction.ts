export function adminOAuthLoginUrl(publicOrigin: string | undefined, uid?: string): URL | undefined {
    if (!publicOrigin) return undefined;
    let target: URL;
    try { target = new URL("/login", publicOrigin); }
    catch { return undefined; }
    if (!["http:", "https:"].includes(target.protocol)) return undefined;
    if (uid) target.searchParams.set("oauth", uid);
    return target;
}
