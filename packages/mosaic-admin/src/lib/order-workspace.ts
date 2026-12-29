import "server-only";
import { prepareWorkspaceFragment } from "./admin-esm-app";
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
    const session = await orderWorkspaceSession(token);
    return prepareWorkspaceFragment({ session, appId: "order-service", base: orderWorkspacePath,
        instanceId: "commerce-orders", locale });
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
