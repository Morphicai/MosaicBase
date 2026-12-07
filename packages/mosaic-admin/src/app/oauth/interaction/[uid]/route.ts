import { readToken } from "@/lib/core";
import { adminOAuthLoginUrl } from "@/lib/oauth-interaction";

const UID = /^[A-Za-z0-9_-]{8,128}$/;

function loginRedirect(uid?: string): Response {
    const target = adminOAuthLoginUrl(process.env.MOSAIC_ADMIN_PUBLIC_URL, uid);
    if (!target) return new Response("Admin public URL is not configured", { status: 503 });
    return Response.redirect(target, 303);
}

/** Existing Admin password/SSO session → Core OAuth interaction, without exposing it to an Agent. */
export async function GET(request: Request, { params }: { params: Promise<{ uid: string }> }) {
    const { uid } = await params;
    if (!UID.test(uid)) return loginRedirect();
    const token = readToken(request.headers);
    if (!token) return loginRedirect(uid);
    try {
        const api = new URL(process.env.MOSAIC_API_URL || "http://localhost:8084/api");
        const response = await fetch(`${api.origin}/oauth/interaction/${encodeURIComponent(uid)}/session`, {
            method: "POST", headers: { Authorization: `Bearer ${token}`, cookie: request.headers.get("cookie") || "" }, cache: "no-store", redirect: "manual",
            signal: AbortSignal.timeout(15000),
        });
        if (response.status === 401) return loginRedirect(uid);
        const location = response.headers.get("location");
        if (response.status !== 303 || !location) return new Response("OAuth interaction unavailable", { status: 502 });
        const issuer = process.env.MOSAIC_OAUTH_ISSUER || process.env.MOSAIC_PORTAL_PUBLIC_URL;
        if (!issuer) return new Response("OAuth issuer is not configured", { status: 503 });
        const target = new URL(location, issuer);
        if (target.origin !== new URL(issuer).origin || !target.pathname.startsWith("/oauth/")) return new Response("Invalid OAuth resume target", { status: 502 });
        return Response.redirect(target, 303);
    } catch {
        return new Response("OAuth interaction unavailable", { status: 502 });
    }
}
