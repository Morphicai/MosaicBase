import "server-only";
import { createHash } from "node:crypto";
import { cache } from "react";
import { headers } from "next/headers";
import { dictionary } from "./dictionary";
import { allowedCommerceSections, commerceSections, hasCommerceSectionPermission } from "./commerce-sections";
import { embedEntries } from "./embed";
import { orderWorkspaceEnabled, prepareOrderWorkspace, orderWorkspacePath } from "./order-workspace";
import { requireAdmin, sessionToken } from "./session";

export const commerceRoute = cache(async () => {
    const { locale } = await dictionary();
    if (!orderWorkspaceEnabled()) return { kind: "not-found", locale } as const;
    const address = (await headers()).get("x-esmapp-address") ?? "";
    const [path] = address.split("?", 1);
    const landing = path === orderWorkspacePath || path === orderWorkspacePath + "/";
    const section = path.slice(orderWorkspacePath.length + 1);
    const permission = commerceSections.find(entry => entry.key === section)?.permission;
    if (!landing && (!path.startsWith(orderWorkspacePath + "/") || !permission)) return { kind: "not-found", locale } as const;

    const { user } = await requireAdmin();
    const token = await sessionToken();
    if (!user || !token) return { kind: "unavailable", locale } as const;
    try {
        const entries = await embedEntries(token, user);
        if (!entries.some(entry => entry.key === "order-service" && entry.embedUrl)) {
            return { kind: "forbidden", locale } as const;
        }
        if (landing) {
            const first = allowedCommerceSections(user)[0];
            return first ? {
                kind: "redirect", location: orderWorkspacePath + "/" + first.key + address.slice(path.length), locale,
            } as const : { kind: "forbidden", locale } as const;
        }
        if (!hasCommerceSectionPermission(user, section)) {
            return { kind: "forbidden", locale } as const;
        }
        const result = await prepareOrderWorkspace(token, locale);
        if (result.kind === "not-found") return { kind: "not-found", locale } as const;
        if (result.kind !== "plan") return { kind: "unavailable", locale } as const;
        const { plan } = result;
        const snapshot = plan.fragment.snapshot as {
            appKey: string | null;
            apps: string[];
            perms: string[];
            commerceSelection?: { app: string | null; order: string | null };
        };
        if (!hasCommerceSectionPermission({ type: user.type, perms: snapshot?.perms ?? [] }, section)) {
            return { kind: "forbidden", locale } as const;
        }
        // Order is read from the committed URL. All other activation data must agree.
        const activationData = {
            ...snapshot,
            commerceSelection: snapshot.commerceSelection && { app: snapshot.commerceSelection.app },
        };
        const reuseKey = createHash("sha256").update(JSON.stringify({
            user: user.id,
            scope: section === "settings" ? "settings" : "app-workspace",
            activationData,
            hostContext: plan.fragment.hostContext,
        })).digest("hex");
        return { kind: "ready", locale, approved: { plan, reuseKey },
            app: { appKey: snapshot.appKey, apps: snapshot.apps, defaultApp: snapshot.apps[0] } } as const;
    } catch (error) {
        const denied = typeof error === "object" && error !== null && "code" in error && error.code === "denied";
        return { kind: denied ? "forbidden" : "unavailable", locale } as const;
    }
});
