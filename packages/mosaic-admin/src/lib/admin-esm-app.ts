import "server-only";
import { headers } from "next/headers";
import { createRegistry } from "@norejs/esmapp/server";
import { prepareNextESMApp } from "@norejs/esmapp/next";
import { core, CoreError, publicOrigin } from "./core";
import { adminPlaneProxy, workspaceAssetDigest, type EmbedSession } from "./embed";

export async function adminEsmAppSession(token: string, entryKey: string) {
    if (!/^[a-z][a-z0-9-]{0,49}$/.test(entryKey)) throw new CoreError("notFound", 404);
    const session = await core<EmbedSession>(`auth/embed/${entryKey}/session`, token, "POST", { mode: "esmapp" });
    if (session.entry.key !== entryKey || !session.entry.adminEsmAppId)
        throw new CoreError("forbidden", 403);
    return session;
}

export function prepareWorkspaceFragment({ session, appId, base, instanceId, locale }: {
    session: EmbedSession;
    appId: string;
    base: string;
    instanceId: string;
    locale: string;
}) {
    const origin = publicOrigin();
    const scope = session.entry.scope;
    return prepareNextESMApp({
        origin,
        app: createRegistry().register({
            appId,
            base,
            appBase: new URL(`/admin/${scope}/`, origin).href,
            authorize: () => true,
            headers: () => ({ authorization: `Bearer ${session.token}`, "accept-language": locale }),
            transport: request => adminPlaneProxy(request, scope, ["_esmapp", "fragment"]),
        }),
        instanceId,
        headers,
    });
}

export async function prepareAdminEsmApp(token: string, entryKey: string, locale: string) {
    const session = await adminEsmAppSession(token, entryKey);
    const base = `/embed/${entryKey}`;
    const result = await prepareWorkspaceFragment({ session, appId: session.entry.adminEsmAppId!, base, instanceId: entryKey, locale });
    if (result.kind === "plan") {
        const { entry, styles } = result.plan.browser;
        if ([entry, ...styles].some(url => !workspaceAssetDigest(new URL(url).pathname.split("/").at(-1) ?? "")))
            throw new Error("Registered Admin ESMApp assets require content-addressed paths");
    }
    return { result, scope: session.entry.scope, base };
}
