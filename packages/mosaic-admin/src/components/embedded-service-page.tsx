import { notFound, redirect } from "next/navigation";
import { dictionary } from "@/lib/dictionary";
import { requireAdmin, sessionToken } from "@/lib/session";
import {
    filterEmbedEntries,
    findEmbedEntry,
    type EmbedEntry,
} from "@/lib/embed";
import { StatusPanel } from "@/components/status-panel";
import { defaultOrderWorkspaceApp, orderWorkspaceEnabled } from "@/lib/order-workspace";
import { EmbedHost } from "@/components/embed-host";
import { AdminEsmApp } from "@/components/admin-esm-app";
import { prepareAdminEsmApp } from "@/lib/admin-esm-app";
import { ESMAppError } from "@norejs/esmapp/server";
import { core, CoreError } from "@/lib/core";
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
    if (application.renderMode === "esmapp") {
        let workspace: Awaited<ReturnType<typeof prepareAdminEsmApp>>;
        try {
            workspace = await prepareAdminEsmApp((await sessionToken())!, serviceKey, locale);
        } catch (error) {
            if (error instanceof CoreError && error.failureCode === "APPLICATION_ESMAPP_APPROVAL_REQUIRED")
                return <StatusPanel t={t} kind="workspaceApprovalRequired" retry="" />;
            if ((error instanceof ESMAppError && error.code === "denied") ||
                (error instanceof CoreError && error.kind === "forbidden")) return <StatusPanel t={t} kind="forbidden" />;
            return <StatusPanel t={t} retry="" />;
        }
        const { base, scope, result } = workspace;
        if (result.kind === "redirect") redirect(`${base}${result.to.pathname}${result.to.search}${result.to.hash}`);
        if (result.kind !== "plan") notFound();
        return <AdminEsmApp entryKey={serviceKey} base={base} scope={scope} plan={result.plan} locale={locale}
            messages={{ unavailable: t.unavailable, retry: t.retry, loading: application.menuTitle }} />;
    }
    const childSegments = segments.slice(1);
    if (!commerce && childSegments.some(part => part === "." || part === ".." || /[\\/]/.test(part))) notFound();
    const parameters = new URLSearchParams();
    for (const [key, values] of Object.entries(query)) {
        for (const value of Array.isArray(values) ? values : values === undefined ? [] : [values]) parameters.append(key, value);
    }
    const childAddress = childSegments.map(encodeURIComponent).join("/") + (parameters.size ? "?" + parameters : "");
    const iframeApp = appKey ?? (orderNo ? await defaultOrderWorkspaceApp((await sessionToken())!).catch(() => undefined) : undefined);
    if (orderNo && !iframeApp) return <StatusPanel t={t} kind="forbidden" />;
    return (
        <div className={commerce ? "absolute inset-x-3 inset-y-0 sm:inset-x-5 lg:inset-x-6" : "absolute inset-0"}>
        <EmbedHost
            serviceKey={serviceKey}
            title={application.menuTitle}
            locale={locale}
            t={t}
            childAddress={commerce ? undefined : childAddress}
            commerceSelection={iframeApp ? { app: iframeApp, order: orderNo } : undefined}
        />
        </div>
    );
}

export default function EmbedPage(props: Parameters<typeof EmbeddedPage>[0]) {
    return <EmbeddedPage {...props} />;
}
