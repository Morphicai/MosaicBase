import { entryState, sessionToken } from "@/lib/session";
import { publicOrigin } from "@/lib/core";
import { adminPlaneProxy } from "@/lib/embed";
import { orderWorkspaceSession } from "@/lib/order-workspace";

const key = /^[a-z][a-z0-9-]{0,49}$/;
const id = /^[a-f0-9-]{36}$/i;

async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
    const rawPath = await context.params.then(value => value.path);
    let path = rawPath[0] === "v1" ? rawPath.slice(1) : rawPath;
    if (path[0] === "apps" && path.length >= 2) path = path.slice(1);
    const [app, resource, record, action, nested, final] = path;
    const isRead = request.method === "GET";
    const method = request.method;
    const settings = app === "app-settings" && ((isRead && path.length === 1)
        || (method === "PUT" && path.length === 2 && key.test(resource)));
    const catalogWrite = key.test(app) && (
        (resource === "product-types" && path.length === 3 && /^[a-z][a-z0-9-]{0,79}$/.test(record) && method === "PUT") ||
        (resource === "product-categories" && path.length === 3 && key.test(record) && ["PUT", "DELETE"].includes(method)) ||
        (resource === "subscription-groups" && path.length === 3 && /^[a-z][a-z0-9-]{0,59}$/.test(record) && method === "PUT") ||
        (resource === "products" && ((path.length === 2 && method === "POST") ||
            (path.length === 3 && method === "PATCH") || (path.length === 4 && action === "channels" && method === "PUT"))) ||
        (resource === "provider-connections" && ((path.length === 2 && method === "POST") ||
            (path.length === 3 && method === "PATCH") ||
            (path.length === 4 && action === "check" && method === "POST") ||
            (path.length === 6 && action === "events" && final === "retry" && method === "POST")))
    );
    const allowed = settings || catalogWrite || (path.length === 1 && app === "apps" && isRead) || (key.test(app) && (isRead
        ? ["orders", "subscriptions", "market-settings", "products", "product-categories", "product-types", "subscription-groups", "provider-connections"].includes(resource)
        : (resource === "orders" && id.test(record) && (
            (path.length === 4 && ["refunds", "sync"].includes(action)) ||
            (path.length === 5 && action === "fulfillment" && nested === "retry") ||
            (path.length === 6 && action === "refunds" && id.test(nested) && final === "recover")
          )) || (resource === "subscriptions" && path.length === 4 && id.test(record) && ["cancel", "sync"].includes(action))));
    if (!allowed) return new Response(null, { status: 404 });
    if (!isRead && request.headers.get("origin") !== publicOrigin()) return new Response(null, { status: 403 });
    const entry = await entryState();
    if (entry.state !== "ready") return new Response(null, { status: 401 });
    try {
        const session = await orderWorkspaceSession((await sessionToken())!);
        const headers = new Headers();
        headers.set("authorization", `Bearer ${session.token}`);
        const type = request.headers.get("content-type");
        if (type) headers.set("content-type", type);
        const upstream = new Request(request, { headers });
        const upstreamPath = (settings || path[0] === "apps") ? ["v1", ...path] : ["v1", "apps", ...path];
        return await adminPlaneProxy(upstream, "commerce", upstreamPath);
    } catch {
        return new Response(null, { status: 403 });
    }
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
