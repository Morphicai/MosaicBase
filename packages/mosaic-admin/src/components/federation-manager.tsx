"use client";

import { useEffect, useState } from "react";
import { OFFICIAL_MF_CATALOG } from "@mosaic-base/common/dist/utils/official-mf-catalog";
import { matches } from "@mosaic-base/permission";
import { Blocks, Monitor, Server } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SkeletonRegion, SkeletonRows } from "@/components/ui/skeleton";
import zhMessages from "@/lib/messages/zh-CN.json";
import enMessages from "@/lib/messages/en-US.json";
import { MfCapabilitySummary } from "./mf-capability-summary";
import { ServiceFieldTip } from "./service-directory-details";

import type { MfRegistry, Producer, Release, Target } from "@/lib/service-workspace-contract";
type Action = { producer: Producer; release: Release; disable: boolean; expectedRevision: number };

const legacyOfficialIds = new Map<string, string>(Object.values(OFFICIAL_MF_CATALOG)
    .flatMap(({ abilities }) => abilities.map(({ mosaicId, legacyId }) => [mosaicId, legacyId])));

const shortVersion = (version: string) => version.replace(/\+([a-f0-9]{8})[a-f0-9]+$/, "+$1");

async function read<T>(path: string, body?: object): Promise<T> {
    const response = await fetch("/api/mf/" + path, {
        cache: "no-store",
        ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw new Error(problem?.message ?? String(response.status));
    }
    return response.json();
}

export function FederationManager({ permissions, locale, ownerId, snapshot, onChanged }: {
    permissions: string[];
    locale: string;
    ownerId?: number;
    snapshot?: MfRegistry | null;
    onChanged?: (registry: MfRegistry) => void;
}) {
    const messages = locale === "zh-CN" ? zhMessages : enMessages;
    const t = messages.mfRegistryUi;
    const publishers: Record<string, { name: string; description: string }> = messages.mfRegistryPublishers;
    const descriptions: Record<string, string> = messages.mfRegistryDescriptions;
    const allowed = (action: string) => permissions.some(permission => matches(permission, "platform:mf:" + action));
    const canRead = allowed("read");
    const [loaded, setRegistry] = useState<MfRegistry | null>(null);
    const registry = snapshot === undefined ? loaded : snapshot;
    const [target, setTarget] = useState<Target>("browser");
    const [filter, setFilter] = useState("");
    const [action, setAction] = useState<Action | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    useEffect(() => {
        if (!canRead || snapshot !== undefined) return;
        let live = true;
        void read<MfRegistry>("registry")
            .then(value => { if (live) setRegistry(value); })
            .catch(error => { if (live) setError(error.message); });
        return () => { live = false; };
    }, [canRead, snapshot]);

    async function confirm() {
        if (!action || !registry) return;
        setBusy(true); setError("");
        const { producer, release, disable } = action;
        try {
            await read("selection", { producer: producer.key, version: disable ? null : release.version, expectedRevision: action.expectedRevision });
            setAction(null);
            const next = await read<MfRegistry>("registry");
            setRegistry(next); onChanged?.(next);
        } catch (cause) {
            const status = cause instanceof Error ? cause.message : "";
            if (status.startsWith("MF_ACTIVE_CAPABILITY_CONFLICT")) {
                setError(t.conflictMessage.replace("{id}", status.split(": ").at(-1) ?? ""));
                setAction(null);
            } else if (status === "MF_REVISION_CONFLICT" || status === "409") {
                setError(t.stale);
                setAction(null);
                await read<MfRegistry>("registry").then(next => { setRegistry(next); onChanged?.(next); }, () => {});
            } else {
                setError(t.failed);
                setAction(null);
            }
        } finally { setBusy(false); }
    }

    const query = filter.trim().toLowerCase();
    const producers = registry?.producers.filter(producer => (ownerId === undefined || producer.owner === String(ownerId)) && producer.releases.some(release =>
        release.declaration.targets[target] && (producer.key.includes(query) || producer.application?.name.toLowerCase().includes(query) ||
            release.version.includes(query) || release.declaration.capabilities.some(cap => cap.id.includes(query))))) ?? [];
    const impact = action ? [...new Set([
        ...action.release.declaration.capabilities.map(cap => cap.id),
        ...(action.producer.releases.find(release => release.version === action.producer.liveVersion)?.declaration.capabilities.map(cap => cap.id) ?? []),
    ])] : [];

    return <div className="space-y-5">
        <Card>
            <CardHeader><CardTitle>{ownerId == null ? t.title : t.releases}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
                {error && <p role="alert" className="text-sm text-destructive">{error === "403" ? t.accessRequired : error}</p>}
                {!canRead ? <p className="text-sm text-muted-foreground">{t.accessRequired}</p>
                : !registry && !error ? <SkeletonRegion label={t.loading}><SkeletonRows rows={3} /></SkeletonRegion>
                : registry && <>
                    {ownerId == null && registry.extensions && <p className="text-sm text-muted-foreground">{t.discoveryHint}</p>}
                    {registry.namespaces.filter(entry => entry.error && (ownerId == null || entry.serviceId === ownerId)).map(entry => <p key={entry.serviceId} role="status" className="break-words text-sm text-muted-foreground">
                        <code>app.{entry.publisherKey}</code> · {entry.error}
                    </p>)}
                    <div className="flex flex-wrap items-center gap-2">
                        {(["browser", "node"] as const).map(end => {
                            const Icon = end === "browser" ? Monitor : Server;
                            return <Button key={end} type="button" variant={end === target ? "secondary" : "outline"} onClick={() => setTarget(end)} aria-pressed={end === target}>
                                <Icon aria-hidden className="size-4" />{end === "browser" ? "Browser" : "Node"}
                            </Button>;
                        })}
                        {ownerId == null && <Input className="max-w-sm" aria-label={t.searchLabel} placeholder={t.searchPlaceholder} value={filter} onChange={event => setFilter(event.target.value)} />}
                        <Badge variant="outline">{t.revision} {registry.revision}</Badge>
                    </div>
                    {!producers.length && <EmptyState icon={<Blocks aria-hidden className="size-5" />} title={t.noMatches} />}
                {producers.map(producer => {
                    const official = producer.official ? publishers[producer.key.replace(/^mosaic\./, "platform.")] : undefined;
                    const name = official?.name ?? producer.application?.name ?? producer.key;
                    const description = official?.description ?? producer.application?.description;
                    const releases = producer.releases.filter(release => release.declaration.targets[target]);
                    const count = new Set(releases.flatMap(release => release.declaration.capabilities.filter(cap => cap.exposes[target]).map(cap => cap.id))).size;
                    return <details key={producer.key} className="rounded-md border p-3">
                        <summary className="cursor-pointer break-words text-sm font-medium">
                            <span className="ml-1 inline-flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 align-middle">
                                <span>{name}</span>
                                {producer.official && <code className="text-xs text-muted-foreground">{producer.key}</code>}
                                {!producer.official && <Badge variant="secondary"><code>{producer.key.split(".").slice(0, 2).join(".")}</code></Badge>}
                                {name !== producer.key && <code className="break-all text-xs text-muted-foreground">{producer.key}</code>}
                                <Badge variant="outline">{t.capabilityCount.replace("{count}", String(count))}</Badge>
                                {producer.official && <Badge variant="secondary">{t.officialLocked}</Badge>}
                                {producer.liveVersion ? <code className="text-xs text-muted-foreground" title={producer.liveVersion}>{shortVersion(producer.liveVersion)}</code> : <Badge variant="outline">{t.inactive}</Badge>}
                            </span>
                        </summary>
                        {description && <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>}
                        {releases.map(release => {
                            return <div key={release.version} className="mt-3 space-y-2 border-t pt-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="break-all font-mono text-xs" title={release.version}>{shortVersion(release.version)}</span>
                                    <Badge variant={release.status === "active" ? "secondary" : "outline"}>{release.status === "active" ? t.active : release.published ? messages.applicationRuntimeUi.published : t.verified}</Badge>
                                    {!!release.conflicts.length && <span className="text-sm text-destructive">
                                        {t.conflictingIds}{release.conflicts.join(", ")}
                                    </span>}
                                    {release.status === "active" && <ServiceFieldTip label={t.loadingUnobserved}>{t.unobservedHint}</ServiceFieldTip>}
                                    {!producer.official && allowed("activate") &&
                                        (release.status === "active" || (registry.extensions && !release.conflicts.length && (!release.declaration.targets.node || registry.nodeExtensions))) &&
                                        <Button size="sm" variant="outline" onClick={() => setAction({ producer, release, disable: release.status === "active", expectedRevision: registry.revision })}>
                                            {release.status === "active" ? t.disable : t.activate}
                                        </Button>}
                                </div>
                                {release.declaration.capabilities.filter(cap => cap.exposes[target]).map(cap => <div key={cap.id} className="rounded bg-muted/40 p-2 text-sm">
                                    <MfCapabilitySummary id={cap.id} major={cap.major} targets={Object.keys(cap.exposes)}
                                        description={(producer.official ? descriptions[legacyOfficialIds.get(cap.id) ?? cap.id] : undefined) ?? cap.description} />
                                    <p className="mt-1 break-words text-xs text-muted-foreground">{t.usage}: <code>{cap.usage}</code></p>
                                </div>)}
                            </div>;
                        })}
                    </details>;
                })}
                </>}
            </CardContent>
        </Card>
        <Dialog open={Boolean(action)} onOpenChange={open => { if (!open && !busy) setAction(null); }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{action?.disable ? t.disable : t.activate}</DialogTitle>
                    <DialogDescription>{t.affected}: {impact.join(", ")}</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                    <Button variant="outline" disabled={busy} onClick={() => setAction(null)}>{t.cancel}</Button>
                    <Button disabled={busy} onClick={() => void confirm()}>{t.confirm}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    </div>;
}
