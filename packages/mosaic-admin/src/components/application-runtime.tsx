"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import en from "@/lib/messages/en-US.json";
import zh from "@/lib/messages/zh-CN.json";
import type { ServiceEntry, ServiceWorkspace } from "@/lib/service-management";
import type { ApplicationDeclaration, ApplicationOperations, MfRegistry, ServiceMount } from "@/lib/service-workspace-contract";

type Copy = typeof en.applicationRuntimeUi;

export function ServiceMounts({ mounts, t }: { mounts: ServiceMount[]; t: Copy }) {
    if (!mounts.length) return null;
    return <ul className="space-y-1">
        {mounts.map(mount => <li key={JSON.stringify([mount.origin, mount.pattern, mount.zoneKey, mount.kind, mount.defaultApp])} className="flex flex-wrap items-center gap-2 text-sm">
            <code className="break-all">{mount.origin}{mount.pattern}</code>
            <Badge variant="outline">{t.mountState[mount.state]}</Badge>
            {mount.preferred && <Badge variant="secondary">{t.preferred}</Badge>}
        </li>)}
    </ul>;
}

export function ApplicationRuntime({ service, declaration, snapshot, locale, busy, canRevokeMf, onRevokeMf }: {
    service: ServiceEntry; declaration?: ApplicationDeclaration; snapshot: ServiceWorkspace; locale: string;
    busy: boolean; canRevokeMf: boolean; onRevokeMf: () => void;
}) {
    const t = (locale === "zh-CN" ? zh : en).applicationRuntimeUi;
    const [result, setResult] = useState<ApplicationOperations | null>();
    const [retry, setRetry] = useState(0);
    const { key, id, configurationRevision } = service;
    useEffect(() => {
        const abort = new AbortController();
        void fetch(`/api/service-applications/${key}/operations`, { cache: "no-store", signal: abort.signal })
            .then(async response => {
                if (!response.ok) throw new Error(String(response.status));
                const current: ApplicationOperations = await response.json();
                if (!abort.signal.aborted) setResult(current);
            })
            .catch(() => { if (!abort.signal.aborted) setResult(null); });
        return () => abort.abort();
    }, [key, id, configurationRevision, retry, snapshot]);

    const view = result?.serviceId === id && result?.rowRevision === configurationRevision ? result : undefined;
    const candidate = declaration?.candidate;
    const active = declaration?.activeDeclaration;
    const observed = !declaration?.error && candidate &&
        (!active || candidate.integrationFingerprint === declaration?.activeFingerprint) ? candidate.declaration : active;
    const install = active?.install ?? observed?.install;
    const permissions = Object.entries(active?.permissions ?? {}).flatMap(([resource, definition]) =>
        (Array.isArray(definition) ? definition : Object.keys(definition.actions)).map(action => `${service.key}:${resource}:${action}`));
    const registry: MfRegistry | null = snapshot.mfRegistry;
    const credential = registry?.identities?.find(item => item.serviceId === service.id);
    const grantsEffective = service.enabled !== false && !!service.grants?.includes("shell-config:read") && registry?.nodeExtensions;
    const producer = registry?.producers.some(item => item.owner === String(service.id));
    const kind = service.builtin ? t.fixed : service.key === "mosaic-default-site" ? t.defaultSite : declaration ? t.application : t.service;

    return <section className="space-y-4 border-b pb-4 text-sm" aria-label={t.title} data-testid={`application-runtime-${key}`}>
        <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{t.title}</h3>
            <Badge variant="secondary">{kind}</Badge>
            {declaration && <Badge variant="outline">{declaration.deploymentAttempt ? t.managed : t.independent}</Badge>}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
            <div><dt className="text-muted-foreground">{t.instance}</dt>
                <dd>{service.builtin ? "—" : id} · {t.configRevision} {configurationRevision}</dd></div>
            {declaration && <>
                <div><dt className="text-muted-foreground">{t.sourceRevision}</dt><dd>{declaration.sourceRevision}</dd></div>
                <div className="col-span-2 min-w-0"><dt className="text-muted-foreground">{t.source}</dt>
                    <dd className="break-all"><code>{declaration.origin}</code></dd></div>
                <div className="min-w-0"><dt className="text-muted-foreground">{t.declaredVersion}</dt>
                    <dd>{candidate ? <code title={candidate.integrationFingerprint}>v{candidate.declaration.manifestVersion} · {candidate.integrationFingerprint.slice(0, 12)}</code> : "—"}</dd></div>
                <div className="min-w-0"><dt className="text-muted-foreground">{t.appliedVersion}</dt>
                    <dd>{active && declaration.activeFingerprint
                        ? <code title={declaration.activeFingerprint}>v{active.manifestVersion} · {declaration.activeFingerprint.slice(0, 12)}</code> : "—"}</dd></div>
                {declaration.deploymentAttempt && <div className="col-span-2"><dt className="text-muted-foreground">{t.deployment}</dt>
                    <dd>{declaration.deploymentAttempt} · {t.appliedDeployment} {declaration.activeDeploymentAttempt ?? "—"}</dd></div>}
                {install && <div><dt className="text-muted-foreground">{t.installRequirement}</dt>
                    <dd>{install.required ? t.required : t.optional}{install.version ? " · v" + install.version : ""}</dd></div>}
            </>}
        </dl>
        {service.key === "mosaic-default-site" && <p className="text-muted-foreground">{t.defaultSiteRoutes}</p>}
        {result === null ? <div className="flex items-center gap-2"><p role="status" className="text-muted-foreground">{t.unavailable}</p>
            <Button size="sm" variant="outline" onClick={() => setRetry(retry + 1)}>{t.retry}</Button></div>
            : !view ? <p role="status" className="text-muted-foreground">{t.reading}</p> : <>
                {view.services.flatMap(row => {
                    const page = row.entryType === "zone" && row.pathPattern;
                    const planes = row.gateway.filter(route => route.plane !== "page" &&
                        (route.routed || snapshot.entries.find(entry => entry.key === row.key)?.gatewayTargets?.[route.plane]));
                    const admin = row.entryType === "embed";
                    if (!page && !admin && !planes.length) return [];
                    return <div key={row.key} className="space-y-2 rounded-md border p-3">
                        {page && <div className="flex flex-wrap items-center gap-2">
                            <span>{row.portalAsset ? t.asset : t.page}</span><code className="break-all">{row.pathPattern}</code>
                            {row.pageEntryName && <code className="break-all">mosaic://{row.pageEntryName}</code>}
                            <Badge variant="outline">{!row.pageEnabled ? t.paused : row.primaryRoute ? t.primaryRoute
                                : row.portalVisibility === "mapped-only" ? t.mappedOnly : t.routeUnavailable}</Badge>
                        </div>}
                        {admin && <div className="flex flex-wrap items-center gap-2">
                            <span>{t.admin}</span><Badge variant="outline">{row.adminMode === "esmapp" ? "ESMApp"
                                : row.adminMode === "iframe" ? "iframe" : t.routeUnavailable}</Badge>
                            {row.savedEsmApp && row.adminMode !== "esmapp" && <span className="text-muted-foreground">{t.savedApproval}</span>}
                            {row.permCodes.map(code => <code key={code} className="break-all">{code}</code>)}
                        </div>}
                        {planes.map(route => <div key={route.plane} className="flex flex-wrap items-center gap-2">
                            <code>/{route.plane === "publicApi" ? "api" : route.plane}/{row.scope}/*</code>
                            <Badge variant="outline">{route.routed ? t.routed : t.routeUnavailable}</Badge>
                        </div>)}
                        <ServiceMounts mounts={view.mounts.filter(mount => mount.zoneKey === row.key)} t={t} />
                    </div>;
                })}
            </>}
        {!!permissions.length && <div className="space-y-1">
            <h4 className="font-medium">{t.permissions}</h4>
            <div className="flex flex-wrap gap-2">{permissions.map(code => <code key={code} className="break-all">{code}</code>)}</div>
        </div>}
        {declaration && <div className="space-y-1">
            <h4 className="font-medium">{t.requiredSdk}</h4>
            {observed?.sdkRequirements?.length ? <ul className="space-y-1">{observed.sdkRequirements.map(item =>
                <li key={item.id + item.target} className="flex flex-wrap gap-2"><code className="break-all">{item.id}</code>
                    <Badge variant="outline">{item.target === "browser" ? "Browser" : "Node"} · v{item.major}</Badge></li>)}</ul>
                : <p className="text-muted-foreground">{t.sdkNotDeclared}</p>}
        </div>}
        {credential && <div className="space-y-2">
            <h4 className="font-medium">{t.nodeGrants}</h4>
            <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{grantsEffective ? t.credentialReady : t.credentialUnavailable}</Badge>
                {credential.nodeCapabilities.map(code => <code key={code} className="break-all">{code}</code>)}
                {canRevokeMf && registry?.extensions && <Button size="sm" variant="outline" disabled={busy} onClick={onRevokeMf}>{t.revokeCredential}</Button>}
            </div>
        </div>}
        {(producer || credential || observed?.sdkRequirements?.length) ? <p className="text-muted-foreground">{t.loadingUnobserved}</p> : null}
    </section>;
}
