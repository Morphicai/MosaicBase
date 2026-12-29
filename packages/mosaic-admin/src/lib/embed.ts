import { matches } from "@mosaic-base/permission";
import { createHash } from "node:crypto";
import { core, CoreError, publicOrigin } from "./core";
import { dictionary } from "./dictionary";
import type { ResolvedText, TextReference } from "@mosaic-base/site-contract";
export type EmbedEntry = {
    key: string;
    scope?: string;
    trustLevel?: string;
    menuTitle: string;
    menuTitleReference?: TextReference;
    embedUrl?: string;
    renderMode?: "esmapp";
    permCode?: string;
    permCodes?: string[];
    children?: EmbedEntry[];
};
export type EmbedSession = {
    token: string;
    expiresIn: number;
    entry: { key: string; scope: string; trustLevel: string; url: string; adminEsmAppId?: string };
    user: { id: string; account: string; fullName: string };
    perms: string[];
};
export function filterEmbedEntries(
    tree: EmbedEntry[],
    user: { type: number; perms: string[] },
): EmbedEntry[] {
    return tree.flatMap((node) => {
        const children = filterEmbedEntries(node.children || [], user);
        const required = node.permCodes?.length
            ? node.permCodes
            : node.permCode
            ? [node.permCode]
            : ["platform:service:read"];
        const allowed =
            !!node.scope &&
            !!node.embedUrl &&
            (user.type === 0 ||
                required.some((code) =>
                    user.perms.some((p) => matches(p, code)),
                ));
        if (!allowed && !children.length) return [];
        return [
            { ...node, ...(!allowed ? { embedUrl: undefined } : {}), children },
        ];
    });
}
export function findEmbedEntry(
    tree: EmbedEntry[],
    key: string,
): EmbedEntry | undefined {
    for (const node of tree) {
        if (node.key === key) return node;
        const found = findEmbedEntry(node.children || [], key);
        if (found) return found;
    }
    return undefined;
}
export async function embedEntries(
    token: string,
    user: { type: number; perms: string[] },
) {
    const tree = filterEmbedEntries(
        await core<EmbedEntry[]>("system/services/entries", token),
        user,
    );
    const lookup: EmbedEntry[] = [];
    function visit(nodes: EmbedEntry[]) {
        for (const node of nodes) {
            if (node.menuTitleReference) lookup.push(node);
            if (node.children) visit(node.children);
        }
    }
    visit(tree);
    if (!lookup.length) return tree;
    const { locale } = await dictionary();
    const resolved = await core<Array<ResolvedText | null>>("i18n/text/resolve", undefined, "POST", {
        locale, values: lookup.map(node => node.menuTitleReference),
    }).catch(() => []);
    lookup.forEach((node, index) => {
        node.menuTitle = resolved[index]?.text ?? node.menuTitle;
        delete node.menuTitleReference;
    });
    return tree;
}
export async function embedApi(
    request: Request,
    route: string,
    user: { type: number; perms: string[] },
    token: string,
): Promise<Response> {
    if (route === "embed/entries" && request.method === "GET")
        return Response.json(await embedEntries(token, user));
    const match = /^embed\/([a-z][a-z0-9-]{0,49})\/session$/.exec(route);
    if (!match || request.method !== "POST")
        throw new CoreError("notFound", 404);
    if (request.headers.get("origin") !== publicOrigin())
        throw new CoreError("forbidden", 403);
    const session = await core<EmbedSession>(
        `auth/embed/${match[1]}/session`,
        token,
        "POST",
        {},
    );
    const secure = publicOrigin().startsWith("https:") ? "; Secure" : "";
    return Response.json(session, {
        headers: {
            "Cache-Control": "no-store",
            "Set-Cookie": `mosaic_embed_${
                session.entry.scope
            }=${encodeURIComponent(session.token)}; Path=/admin/${
                session.entry.scope
            }/; Max-Age=${session.expiresIn}; HttpOnly; SameSite=Lax${secure}`,
        },
    });
}
const asset = (parts: string[]) => {
    const extension = parts.at(-1) ?? "";
    if (parts[0] === "_esmapp" && parts[1] === "assets" && parts.length >= 3)
        return /\.(m?js|css|svg|png|jpe?g|webp|avif|gif|ico|woff2?|ttf|otf|wasm|json)$/.test(extension);
    return (["assets", "_next"].includes(parts[0]) || (parts.length === 1 && parts[0] === "admin-embed.js")) &&
        /\.(js|css|map|svg|png|jpg|webp|woff2?)$/.test(extension);
};
export function workspaceAssetDigest(filename: string) {
    return /(?:^|[.-])([a-f0-9]{64})\.[a-z0-9]+$/.exec(filename)?.[1];
}

async function readVerifiedWorkspaceAsset(body: ReadableStream<Uint8Array>, digest: string) {
    const reader = body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 20 * 1024 * 1024) {
            await reader.cancel();
            return null;
        }
        chunks.push(value);
    }
    const bytes = Buffer.concat(chunks, size);
    return createHash("sha256").update(bytes).digest("hex") === digest ? bytes : null;
}
const cors = (origin: string | null): Record<string, string> =>
    origin === "null"
        ? {
              "Access-Control-Allow-Origin": "null",
              "Access-Control-Allow-Methods":
                  "GET, POST, PUT, PATCH, DELETE, OPTIONS",
              "Access-Control-Allow-Headers": "Authorization, Content-Type",
              Vary: "Origin",
          }
        : { Vary: "Origin" };
export async function adminPlaneProxy(
    request: Request,
    scope: string,
    parts: string[],
): Promise<Response> {
    const origin = request.headers.get("origin");
    const corsHeaders = cors(origin);
    const failure = (status: number, error: string) =>
        Response.json(
            { error },
            {
                status,
                headers: { ...corsHeaders, "Cache-Control": "no-store" },
            },
        );
    if (
        !/^[a-z][a-z0-9-]{0,49}$/.test(scope) ||
        parts.some(
            (s) =>
                // oxlint-disable-next-line no-control-regex -- Reject C0 controls in embedded path segments.
                !s || s === "." || s === ".." || /[\\/%\u0000-\u001f]/.test(s),
        )
    )
        return failure(400, "validation");
    if (request.method === "OPTIONS") {
        if (origin !== "null") return failure(403, "forbidden");
        return new Response(null, { status: 204, headers: corsHeaders });
    }
    if (
        !["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"].includes(
            request.method,
        )
    )
        return failure(405, "method");
    const publicAsset = ["GET", "HEAD"].includes(request.method) && asset(parts);
    const pinnedDigest = publicAsset && parts[0] === "_esmapp" ? workspaceAssetDigest(parts.at(-1)!) : undefined;
    let token = "";
    let firstParty = false;
    if (!publicAsset) {
        token =
            request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
            "";
        if (!token) {
            const cookie = request.headers
                .get("cookie")
                ?.split(";")
                .map((p) => p.trim())
                .find((p) => p.startsWith(`mosaic_embed_${scope}=`));
            if (cookie)
                try {
                    token = decodeURIComponent(
                        cookie.slice(cookie.indexOf("=") + 1),
                    );
                } catch {}
        }
        if (!token) return failure(401, "unauthenticated");
        try {
            const payload = JSON.parse(
                Buffer.from(token.split(".")[1], "base64url").toString(),
            );
            if (!payload.mosaicEmbed) return failure(403, "forbidden");
            const verified = await core<{
                active: boolean;
                embed?: { scope: string; serviceKey: string; trustLevel?: string };
            }>("auth/introspect", undefined, "POST", {
                token,
                type: "admin",
                audience: payload.mosaicEmbed.serviceKey,
            });
            if (!verified.active || verified.embed?.scope !== scope)
                return failure(403, "forbidden");
            firstParty = verified.embed?.trustLevel === "first-party";
        } catch {
            return failure(403, "forbidden");
        }
    }
    if (
        !publicAsset &&
        origin &&
        origin !== "null" &&
        origin !== publicOrigin()
    )
        return failure(403, "forbidden");
    const base = (process.env.MOSAIC_API_URL || "http://localhost:8084/api")
        .replace(/\/$/, "")
        .replace(/\/api$/, "");
    const suffix = parts.map(encodeURIComponent).join("/");
    const search = new URL(request.url).search;
    const headers: Record<string, string> = {
        ...(token ? { Authorization: "Bearer " + token } : {}),
        ...(parts.join("/") === "_esmapp/fragment" && request.headers.get("accept-language")
            ? { "Accept-Language": request.headers.get("accept-language")! }
            : {}),
        ...(request.headers.get("content-type")
            ? { "Content-Type": request.headers.get("content-type")! }
            : {}),
    };
    let body: ArrayBuffer | undefined;
    if (!["GET", "HEAD"].includes(request.method)) {
        body = await request.arrayBuffer();
        if (body.byteLength > 20 * 1024 * 1024) return failure(413, "tooLarge");
    }
    let upstream: Response;
    try {
        upstream = await fetch(`${base}/admin/${scope}/${suffix}${search}`, {
            method: request.method,
            headers,
            body,
            redirect: "manual",
            cache: "no-store",
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(30000)]),
        });
    } catch {
        return failure(503, "unavailable");
    }
    let responseBody: BodyInit | null = upstream.body;
    if (pinnedDigest && upstream.status < 400) {
        if (upstream.status !== 200 || upstream.headers.has("location")) {
            await upstream.body?.cancel();
            return failure(502, "invalidWorkspaceAsset");
        }
        if (request.method === "GET") {
            const verified = upstream.body && await readVerifiedWorkspaceAsset(upstream.body, pinnedDigest).catch(() => null);
            if (!verified) return failure(502, "invalidWorkspaceAsset");
            responseBody = verified;
        }
    }
    const responseHeaders = new Headers(corsHeaders);
    for (const name of [
        "content-type",
        "cache-control",
        "content-disposition",
        "etag",
        "x-request-id",
    ]) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders.set(name, value);
    }
    const location = upstream.headers.get("location");
    if (location) {
        const target = new URL(location, base);
        if (
            target.origin !== new URL(base).origin ||
            !target.pathname.startsWith(`/admin/${scope}/`)
        )
            return failure(502, "unsafeRedirect");
        responseHeaders.set("Location", target.pathname + target.search);
    }
    responseHeaders.set("X-Content-Type-Options", "nosniff");
    responseHeaders.set("Content-Security-Policy", "sandbox allow-scripts allow-forms allow-downloads" + (firstParty ? " allow-same-origin" : "") + "; frame-ancestors 'self'");
    if (!publicAsset) responseHeaders.set("Cache-Control", "no-store");
    return new Response(responseBody, {
        status: upstream.status,
        headers: responseHeaders,
    });
}
