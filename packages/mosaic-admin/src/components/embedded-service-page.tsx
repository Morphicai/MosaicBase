import { notFound, redirect } from "next/navigation";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import { core } from "@/lib/core";
import {
    filterEmbedEntries,
    findEmbedEntry,
    type EmbedEntry,
} from "@/lib/embed";
import { StatusPanel } from "@/components/status-panel";
import { defaultOrderWorkspaceApp, orderWorkspaceEnabled } from "@/lib/order-workspace";
import { EmbedHost } from "@/components/embed-host";
export async function EmbeddedPage({
    params,
    searchParams,
}: {
    params: Promise<{ segments: string[] }>;
    searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
    const [{ segments }, { t, locale }, entry] = await Promise.all([
        params,
        dictionary(),
        requireAdmin(),
    ]);
    const serviceKey = segments[0];
    const section = segments[1] ?? "order";
    if (!entry.user) return <StatusPanel t={t} />;
    let tree: EmbedEntry[];
    try {
        tree = await core<EmbedEntry[]>(
            "system/services/entries",
            (await sessionToken())!,
        );
    } catch {
        return <StatusPanel t={t} retry={`/embed/${serviceKey}`} />;
    }
    const application = findEmbedEntry(
        filterEmbedEntries(tree, entry.user),
        serviceKey,
    );
    if (!application?.embedUrl) return <StatusPanel t={t} kind="forbidden" />;
    const query = await searchParams;
    const { app, order } = query;
    const commerce = serviceKey === "order-service";
    const orderNo = commerce && typeof order === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(order)
        ? order : undefined;
    const appKey = commerce && typeof app === "string" && /^[a-z][a-z0-9-]{0,49}$/.test(app)
        ? app : undefined;
    if (commerce && orderWorkspaceEnabled()) {
        const search = new URLSearchParams();
        for (const [key, value] of Object.entries(query)) {
            for (const entry of Array.isArray(value) ? value : value === undefined ? [] : [value]) search.append(key, entry);
        }
        if (segments.length > 2 || !["order", "product", "connection", "settings"].includes(section)) notFound();
        const childPath = segments[1] || orderNo ? "/commerce/" + section : "/commerce";
        redirect(childPath + (search.size ? "?" + search : ""));
    }
    const iframeApp = appKey ?? (orderNo ? await defaultOrderWorkspaceApp((await sessionToken())!).catch(() => undefined) : undefined);
    if (orderNo && !iframeApp) return <StatusPanel t={t} kind="forbidden" />;
    return (
        <div className={commerce ? "absolute inset-x-3 inset-y-0 sm:inset-x-5 lg:inset-x-6" : "absolute inset-0"}>
        <EmbedHost
            serviceKey={serviceKey}
            title={application.menuTitle}
            locale={locale}
            t={t}
            commerceSelection={iframeApp ? { app: iframeApp, order: orderNo } : undefined}
        />
        </div>
    );
}

export default function EmbedPage(props: Parameters<typeof EmbeddedPage>[0]) {
    return <EmbeddedPage {...props} />;
}
