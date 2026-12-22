import { core, publicOrigin } from "@/lib/core";
import { adminPlaneProxy, type EmbedSession } from "@/lib/embed";
import { entryState, sessionToken } from "@/lib/session";

const workspaceScopes = new Map([["order-service", "commerce"]]);

async function handle(request: Request, context: {
    params: Promise<{ serviceKey: string; path: string[] }>;
}) {
    const { serviceKey, path } = await context.params;
    const scope = workspaceScopes.get(serviceKey);
    if (!scope || path[0] !== "v1" || path.length < 2) {
        return new Response(null, { status: 404 });
    }
    if (request.method !== "GET" && request.headers.get("origin") !== publicOrigin()) {
        return new Response(null, { status: 403 });
    }
    if ((await entryState()).state !== "ready") return new Response(null, { status: 401 });

    let session: EmbedSession;
    try {
        session = await core<EmbedSession>(
            `auth/embed/${serviceKey}/session`, (await sessionToken())!, "POST", {},
        );
    } catch {
        return new Response(null, { status: 403 });
    }
    if (session.entry.key !== serviceKey || session.entry.scope !== scope || session.entry.trustLevel !== "first-party") {
        return new Response(null, { status: 403 });
    }
    const headers = new Headers({ authorization: `Bearer ${session.token}` });
    const contentType = request.headers.get("content-type");
    if (contentType) headers.set("content-type", contentType);
    return adminPlaneProxy(new Request(request, { headers }), scope, path);
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
