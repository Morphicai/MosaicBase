import "server-only";
import { headers } from "next/headers";
import { createRegistry } from "@norejs/esmapp/server";
import { prepareNextESMApp } from "@norejs/esmapp/next";
import { core, publicOrigin } from "./core";
import { adminPlaneProxy, type EmbedSession } from "./embed";

export const orderWorkspacePath = "/commerce";

export function orderWorkspaceEnabled() {
    return process.env.MOSAIC_ORDER_WORKSPACE_PREVIEW !== "iframe";
}

export async function orderWorkspaceSession(token: string) {
    const session = await core<EmbedSession>("auth/embed/order-service/session", token, "POST", {});
    if (session.entry.key !== "order-service" || session.entry.scope !== "commerce"
        || session.entry.trustLevel !== "first-party") {
        throw new Error("Order workspace registration is unavailable");
    }
    return session;
}

export async function prepareOrderWorkspace(token: string, locale: string) {
    const origin = publicOrigin();
    const session = await orderWorkspaceSession(token);
    return prepareNextESMApp({
        origin,
        app: createRegistry().register({
            appId: "order-service",
            base: orderWorkspacePath,
            appBase: new URL("/admin/commerce/", origin).href,
            authorize: () => true,
            headers: () => ({ authorization: `Bearer ${session.token}`, "accept-language": locale }),
            transport: upstream => adminPlaneProxy(upstream, "commerce", ["_esmapp", "fragment"]),
        }),
        instanceId: "commerce-orders",
        headers,
    });
}

export async function defaultOrderWorkspaceApp(token: string): Promise<string | undefined> {
    const session = await orderWorkspaceSession(token);
    const response = await adminPlaneProxy(new Request(new URL("/admin/commerce/v1/apps", publicOrigin()), {
        headers: { authorization: `Bearer ${session.token}` },
    }), "commerce", ["v1", "apps"]);
    if (!response.ok) return undefined;
    const result = await response.json();
    const app = result.data?.items?.[0];
    return typeof app === "string" && /^[a-z][a-z0-9-]{0,49}$/.test(app) ? app : undefined;
}
