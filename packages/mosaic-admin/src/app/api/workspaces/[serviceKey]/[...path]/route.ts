import { commerceStorefrontSetup } from "@/lib/commerce-storefront-setup";
import { publicOrigin } from "@/lib/core";
import { adminEsmAppSession } from "@/lib/admin-esm-app";
import { orderWorkspaceEnabled, orderWorkspaceSession } from "@/lib/order-workspace";
import { adminPlaneProxy, type EmbedSession } from "@/lib/embed";
import { entryState, sessionToken } from "@/lib/session";

async function handle(request: Request, context: {
    params: Promise<{ serviceKey: string; path: string[] }>;
}) {
    const { serviceKey, path } = await context.params;
    const commerce = serviceKey === "order-service" && orderWorkspaceEnabled();
    if (path[0] !== (commerce ? "v1" : "api") || path.length < 2) {
        return new Response(null, { status: 404 });
    }
    if (request.method !== "GET" && request.headers.get("origin") !== publicOrigin()) {
        return new Response(null, { status: 403 });
    }
    const { state, user } = await entryState();
    if (state !== "ready" || !user) return new Response(null, { status: 401 });
    const token = (await sessionToken())!;

    let session: EmbedSession;
    try {
        session = await (commerce ? orderWorkspaceSession(token) : adminEsmAppSession(token, serviceKey));
    } catch {
        return new Response(null, { status: 403 });
    }
    if (commerce && path.length === 2 && path[1] === "storefront-setup") {
        return commerceStorefrontSetup(request, token, user, session);
    }
    const headers = new Headers({ authorization: `Bearer ${session.token}` });
    const contentType = request.headers.get("content-type");
    if (contentType) headers.set("content-type", contentType);
    return adminPlaneProxy(new Request(request, { headers }), session.entry.scope, path);
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
