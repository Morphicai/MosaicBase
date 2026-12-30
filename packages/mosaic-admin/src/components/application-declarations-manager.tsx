"use client";

import { useState } from "react";
import zhMessages from "@/lib/messages/zh-CN.json";
import enMessages from "@/lib/messages/en-US.json";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { declarationError, declarationLabel, type ApplicationDeclaration, type MfRegistry, type PageEntryApproval } from "@/lib/service-workspace-contract";
import { MfCapabilitySummary } from "./mf-capability-summary";

export function ApplicationDeclarationDetails({ row, locale, registry, canWrite, canApproveEsmApp, editing, busy, onApply, onPublication, onRevokeEsmApp }: {
    row: ApplicationDeclaration; locale: string; registry: MfRegistry | null; canWrite: boolean; editing: boolean; busy: boolean;
    canApproveEsmApp: boolean;
    onApply: (grants: string[], esmAppEntries?: string[], pageEntries?: PageEntryApproval[]) => void; onPublication: () => void;
    onRevokeEsmApp: () => void;
}) {
    const zh = locale === "zh-CN";
    const t = (zh ? zhMessages : enMessages).applicationDeclarationUi;
    const candidate = row.candidate;
    const info = (!row.error && candidate?.declaration) || row.activeDeclaration;
    const appKey = info?.appKey ?? candidate?.declaration.appKey;
    const requested = candidate?.declaration.requests ?? [];
    const initialGrants = row.activeGrants.filter(code => requested.some(request => request.code === code));
    const [choices, setChoices] = useState<string[] | null>(null);
    const grants = choices ?? initialGrants;
    const esmAppOptions = candidate?.declaration.entries.filter(entry => entry.type === "admin" && entry.esmApp) ?? [];
    const [esmAppChoices, setEsmAppChoices] = useState<string[]>();
    const esmApps = esmAppChoices ?? row.activeEsmAppEntries ?? [];
    const canApply = canWrite && !!candidate && (row.state === "pending" || (row.state === "active" && editing));
    const [pageChoices, setPageChoices] = useState<Record<string, PageEntryApproval>>({});
    const pages = candidate?.declaration.entries.filter(entry => entry.type === "page") ?? [];
    const pageRecords = new Map((row.activePageEntries ?? []).map(entry => [entry.entryId, entry]));
    const pageSettings = pages.map(page => {
        const active = pageRecords.get(page.id);
        const defaults: PageEntryApproval = {
            id: page.id, name: active?.pageEntryName ?? page.entryName ?? "",
            portalVisibility: active?.portalVisibility ?? "primary",
            pathMode: active?.pathPattern?.startsWith("/_apps/") ? "internal" : "declared",
        };
        return { page, active, selection: pageChoices[page.id] ?? defaults };
    });
    const hasPageChanges = Object.keys(pageChoices).length > 0;
    const invalidPage = pageSettings.some(({ page, selection }) =>
        selection.name ? !/^[a-z][a-z0-9-]{0,49}$/.test(selection.name) : !!page.entryName || !!pageChoices[page.id]);
    const pageApprovals = pageSettings.map(({ selection }) => selection).filter(selection => selection.name);
    const published = registry?.producers.filter(producer => producer.owner === String(row.serviceId)) ?? [];
    const previews = candidate?.mfPreview?.packages.filter(pkg => !published.some(producer => producer.key === pkg.producer
        && producer.releases.some(release => release.version === pkg.version))) ?? [];

    return <div className="space-y-4">
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-medium">{t.heading}</h3>
                <Badge variant="outline">{declarationLabel(row, zh)}</Badge>
            </div>
            {info?.description?.trim() && <p className="text-sm break-words text-muted-foreground">{info.description.trim()}</p>}
            {row.checkedAt && <p className="text-xs text-muted-foreground">{t.lastDiscovery} · {new Date(row.checkedAt).toLocaleString(locale)}</p>}
            {row.error && <p role="status" className="text-sm break-words text-destructive">{declarationError(row.error, zh)}</p>}
            {row.state === "pending" && candidate && <>
                {row.activeFingerprint && <p className="text-sm text-muted-foreground">
                    {row.hasEsmAppApproval && !row.activeEsmAppEntries?.length ? t.pendingEsmAppHint : t.pendingHint}
                </p>}
                <p className="text-sm font-medium">{t.proposedEntrances}</p>
                {candidate.declaration.entries.length === 0 && <p className="text-sm text-muted-foreground">{t.noEntrances}</p>}
                <ul className="space-y-1 text-sm">
                    {candidate.declaration.entries.map(entry => <li key={entry.id} className="flex flex-wrap gap-2">
                        <span className="text-muted-foreground">{entry.type === "page" ? t.page
                            : entry.type === "asset" ? (zh ? "静态资源" : "Static asset") : entry.type === "admin" ? t.adminEntry : entry.type === "internalApi" ? t.internalApi : "API"}</span>
                        <code className="break-all">{entry.type === "page" || entry.type === "asset" ? entry.pathPattern : entry.type === "admin" ? entry.embedPath
                            : (entry.type === "internalApi" ? "/internal/" : "/api/") + entry.scope + "/*"}</code>
                    </li>)}
                </ul>
            </>}
            {canApply && pageSettings.length > 0 && <fieldset className="space-y-3">
                <legend className="text-sm font-medium">{zh ? "页面入口" : "Page entries"}</legend>
                {pageSettings.map(({ page, active, selection }) => <div className="grid gap-2 sm:grid-cols-2" key={page.id}>
                    <label className="space-y-1 text-sm">
                        <span>{zh ? "入口名" : "Entry name"} <code>{page.pathPattern}</code></span>
                        <Input value={selection.name} maxLength={50} disabled={busy} readOnly={!!active?.pageEntryName}
                            onChange={event => setPageChoices({ ...pageChoices, [page.id]: { ...selection, name: event.target.value } })} />
                    </label>
                    <label className="space-y-1 text-sm">
                        <span>{zh ? "逻辑路径与主站访问" : "Logical path and primary site access"}</span>
                        <select className="h-9 w-full rounded-md border border-input bg-background px-2"
                            disabled={busy || !selection.name}
                            value={selection.pathMode === "internal" ? "internal" : selection.portalVisibility}
                            onChange={event => {
                                const mode = event.target.value;
                                setPageChoices({ ...pageChoices, [page.id]: { ...selection,
                                    pathMode: mode === "internal" ? "internal" : "declared",
                                    portalVisibility: mode === "primary" ? "primary" : "mapped-only" } });
                            }}>
                            <option value="primary">{zh ? "使用声明路径，主站可访问" : "Declared path with primary site access"}</option>
                            <option value="mapped-only">{zh ? "使用声明路径，仅映射域访问" : "Declared path with mapped domains only"}</option>
                            <option value="internal">{zh ? "分配内部路径，仅映射域访问" : "Internal path with mapped domains only"}</option>
                        </select>
                    </label>
                </div>)}
            </fieldset>}
            {canApply && requested.length > 0 && <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-medium">{t.allowedGrants}</legend>
                {requested.map(({ code, reason }) => <label key={code} className="flex items-start gap-2 text-sm">
                    <Checkbox checked={grants.includes(code)} disabled={busy} onCheckedChange={checked =>
                        setChoices(checked === true ? [...grants, code] : grants.filter(value => value !== code))} />
                    <span className="break-words"><code>{code}</code> · {reason}</span>
                </label>)}
            </fieldset>}
            {canApply && canApproveEsmApp && esmAppOptions.length > 0 && <fieldset className="space-y-2">
                <legend className="mb-2 text-sm font-medium">{t.renderMode}</legend>
                {esmAppOptions.map(({ id, embedPath }) => <label key={id} className="flex items-start gap-2 text-sm">
                    <Checkbox checked={esmApps.includes(id)} disabled={busy || (!row.canApproveEsmApp && !esmApps.includes(id))}
                        onCheckedChange={checked => setEsmAppChoices(checked === true
                            ? [...esmApps, id] : esmApps.filter(value => value !== id))} />
                    <span>{t.allowEsmApp} <code>{embedPath}</code></span>
                </label>)}
                {!row.canApproveEsmApp && <p className="text-sm text-muted-foreground">{t.verifyEsmAppDeployment}</p>}
            </fieldset>}
            <div className="flex flex-wrap items-center gap-2">
                {canApply && <Button size="sm" disabled={busy || invalidPage || (row.state === "active" && choices == null && esmAppChoices == null && !hasPageChanges)}
                    onClick={() => onApply(grants, esmAppChoices, pageApprovals.length ? pageApprovals : undefined)}>
                    {row.state === "active" ? (esmAppChoices || hasPageChanges ? t.applyChanges : t.saveGrants) : row.activeFingerprint
                        ? t.applyChanges : t.approve}
                </Button>}
                {canWrite && canApproveEsmApp && (row.hasEsmAppApproval || !!row.activeEsmAppEntries?.length) && <Button size="sm" variant="outline"
                    disabled={busy} onClick={onRevokeEsmApp}>{t.switchToIframe}</Button>}
                {canWrite && row.activeFingerprint && row.state !== "stopped" && <Button size="sm" variant="outline" disabled={busy} onClick={onPublication}>
                    {row.publicEnabled ? (t.unpublishDescription) : (t.publishDescription)}
                </Button>}
                {row.publicEnabled && row.state !== "stopped" && <code className="text-xs break-all">{row.publicPath}</code>}
            </div>
        </div>
        <div className="space-y-2">
            <h3 className="flex flex-wrap items-center gap-2 font-medium">{t.capabilities}
                {appKey && <Badge variant="secondary"><code>app.{appKey}</code></Badge>}
            </h3>
            {previews.map(pkg => <div key={pkg.producer + "@" + pkg.version} className="space-y-2 rounded-md border p-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <code className="break-all">{pkg.producer} · {pkg.version}</code>
                    <Badge variant="outline">{t.declared}</Badge>
                </div>
                {pkg.capabilities.map(cap => <MfCapabilitySummary key={cap.id} {...cap} />)}
            </div>)}
            {!!candidate?.mfPreview?.unavailable && <p className="text-sm text-muted-foreground">{t.previewUnavailable}</p>}
            {!candidate?.mfPreview && !!candidate?.declaration.mfReleases?.length && <p className="text-sm text-muted-foreground">{t.readingCapabilities}</p>}
            {!published.length && !candidate?.declaration.mfReleases?.length && <p className="text-sm text-muted-foreground">{t.noCapabilities}</p>}
        </div>
    </div>;
}
