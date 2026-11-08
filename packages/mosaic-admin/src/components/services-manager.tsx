"use client";
import { Checkbox } from "@/components/ui/checkbox";
import { FederationManager } from './federation-manager';
import { useInterfaceText } from "@/components/providers";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import zhMessages from "@/lib/messages/zh-CN.json";
import enMessages from "@/lib/messages/en-US.json";
import type { ServiceEntry, ServiceWorkspace } from "@/lib/service-management";
import { parseRoutePattern, isReservedRootedPattern, routePatternsOverlap, simulateRouteMatch } from "@mosaic-base/common";
const lines = (text: string) =>
    text
        .split(/[\n,]/)
        .map((v) => v.trim())
        .filter(Boolean);
const metric = (source: unknown, path: string) => {
    let value = source;
    for (const part of path.split("."))
        value =
            value && typeof value === "object"
                ? (value as Record<string, unknown>)[part]
                : undefined;
    return typeof value === "number" ? value : "—";
};
type Draft = {
    data: ServiceEntry;
    editing: boolean;
    simple: boolean;
    targets: string;
    permissions: string;
    grants: string;
};
const editable = (s: ServiceEntry) =>
    ({ ...Object.fromEntries(
        [
            "name",
            "baseUrl",
            "scope",
            "enabled",
            "entryType",
            "embedUrl",
            "pathPattern",
            "parentKey",
            "menuTitle",
            "menuIcon",
            "healthPath",
            "metricsPath",
            "toolsPath",
            "trustLevel",
            "grants",
            "gatewayTargets",
            "permCode",
            "permCodes",
        ]
            .filter((k) => Object.hasOwn(s, k))
            .map((k) => [k, s[k as keyof ServiceEntry]]),
    ), ...(s.id && s.id > 0 ? { expectedServiceId: s.id, expectedRevision: s.configurationRevision } : {}) });
const baseline = (s: ServiceEntry) => ({ expectedServiceId: s.id, expectedRevision: s.configurationRevision });
export function ServicesManager({
    initial,
    canWrite,
    locale,
}: {
    initial: ServiceWorkspace;
    canWrite: boolean;
    locale: string;
}) {
    const text = useInterfaceText();
    const t = (locale === "zh-CN" ? zhMessages : enMessages).serviceUi;
    const [data, setData] = useState(initial),
        [draft, setDraft] = useState<Draft | null>(null),
        [busy, setBusy] = useState(false),
        [error, setError] = useState(""),
        [notice, setNotice] = useState<
            "saved" | "done" | "discovered" | "rollbackUnavailable" | null
        >(null);
    const [pollError, setPollError] = useState(false);
    const [probePath, setProbePath] = useState("");
    const busyRef = useRef(false),
        generationRef = useRef(0);
    const [confirmation, setConfirmation] = useState<{
        title: string;
        action: () => Promise<unknown>;
        impactKey?: string;
    } | null>(null);
    const [impact, setImpact] = useState<
        | { state: "loading" }
        | { state: "unavailable" }
        | {
              state: "ready";
              referencedBy: {
                  applications: Array<{ appId: string; name: string; relation: string }>;
                  gatewayReferences: Array<{ key: string; name: string; planes: string[] }>;
              };
              checkedAt: string;
          }
        | null
    >(null);
    async function request<T = unknown>(
        path: string,
        method = "GET",
        body?: unknown,
    ): Promise<T> {
        let r: Response;
        try {
            r = await fetch("/api/" + path, {
                method,
                signal: AbortSignal.timeout(15000),
                ...(body === undefined
                    ? {}
                    : {
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify(body),
                      }),
            });
        } catch {
            throw new Error(t.actionFailedTryAgain);
        }
        let parsed = true;
        const result = await r.json().catch(() => {
            parsed = false;
            return null;
        });
        if (r.status === 409) throw new Error(text("admin.applications.conflict"));
        if (!r.ok || !parsed)
            throw new Error(result?.message || t.actionFailedTryAgain);
        return result;
    }
    async function refresh() {
        generationRef.current++;
        const [entries, statuses, manifests, events] = await Promise.all([
            request<ServiceWorkspace["entries"]>("services"),
            request<ServiceWorkspace["statuses"]>("services/status"),
            request<ServiceWorkspace["manifests"]>("services/manifests"),
            request<ServiceWorkspace["events"]>("events?limit=30"),
        ]);
        setData({ entries, statuses, manifests, events });
        setPollError(false);
    }
    useEffect(() => {
        let active = true,
            running = false;
        const timer = setInterval(async () => {
            if (running || document.hidden || busyRef.current) return;
            running = true;
            const generation = generationRef.current;
            try {
                const [statuses, manifests, events] = await Promise.all([
                    request<ServiceWorkspace["statuses"]>("services/status"),
                    request<ServiceWorkspace["manifests"]>(
                        "services/manifests",
                    ),
                    request<ServiceWorkspace["events"]>("events?limit=30"),
                ]);
                if (
                    active &&
                    generation === generationRef.current &&
                    !busyRef.current
                ) {
                    setData((previous) => ({
                        ...previous,
                        statuses,
                        manifests,
                        events,
                    }));
                    setPollError(false);
                }
            } catch (e) {
                if (
                    active &&
                    generation === generationRef.current &&
                    !busyRef.current
                )
                    setPollError(true);
            } finally {
                running = false;
            }
        }, 10000);
        return () => {
            active = false;
            clearInterval(timer);
        };
    }, [locale]);
    async function run(action: () => Promise<void>) {
        if (busyRef.current) return;
        busyRef.current = true;
        generationRef.current++;
        setBusy(true);
        setError("");
        setNotice(null);
        try {
            await action();
        } catch (e) {
            setError(e instanceof Error ? e.message : t.actionFailed);
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    }
    function open(row?: ServiceEntry, simple = false) {
        setError("");
        setDraft({
            data: row
                ? { ...row }
                : {
                      key: "",
                      name: "",
                      baseUrl: "",
                      entryType: "none",
                      enabled: true,
                      trustLevel: "third-party",
                      healthPath: "/health",
                  },
            editing: !!row,
            simple,
            targets: JSON.stringify(row?.gatewayTargets || {}, null, 2),
            permissions: (row?.permCodes || []).join("\n"),
            grants: (row?.grants || []).join("\n"),
        });
    }
    function confirm(title: string, action: () => Promise<unknown>, impactKey?: string) {
        setError("");
        setConfirmation({ title, action, impactKey });
    }
    // 影响预览:确认前加载直接引用(应用/Gateway),失败不阻塞也不伪造为空;
    // 提交仍由 action 内捕获的 expectedRevision/expectedServiceId 做 CAS,
    // 预览后被他人修改会按 409 拒绝并要求重新查看
    useEffect(() => {
        if (!confirmation?.impactKey) {
            setImpact(null);
            return;
        }
        let active = true;
        setImpact({ state: "loading" });
        request<{
            referencedBy: {
                applications: Array<{ appId: string; name: string; relation: string }>;
                gatewayReferences: Array<{ key: string; name: string; planes: string[] }>;
            };
            checkedAt: string;
        }>(`services/${confirmation.impactKey}/impact`)
            .then((value) => {
                if (active) setImpact({ state: "ready", referencedBy: value.referencedBy, checkedAt: value.checkedAt });
            })
            .catch(() => {
                if (active) setImpact({ state: "unavailable" });
            });
        return () => {
            active = false;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [confirmation?.impactKey]);
    const textField = (key: keyof ServiceEntry, label: string, type = "text") =>
        draft && (
            <div key={key} className="space-y-2">
                <Label htmlFor={`service-${key}`}>{label}</Label>
                <Input
                    id={`service-${key}`}
                    type={type}
                    value={String(draft.data[key] || "")}
                    disabled={busy || (key === "key" && draft.editing)}
                    maxLength={
                        ["key", "scope", "parentKey"].includes(key)
                            ? 50
                            : undefined
                    }
                    onChange={(e) =>
                        setDraft({
                            ...draft,
                            data: { ...draft.data, [key]: e.target.value },
                        })
                    }
                />
            </div>
        );
    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-semibold tracking-tight">
                        {t.services}
                    </h1>
                    <p className="mt-2 text-sm text-muted-foreground">
                        {
                            t.registerServicesInspectRuntimeStatusReviewDeclarationsAndManageInstallation
                        }
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button
                        variant="outline"
                        disabled={busy}
                        onClick={() => run(refresh)}
                    >
                        {t.refresh}
                    </Button>
                    {canWrite && (
                        <>
                            <Button
                                variant="outline"
                                disabled={busy}
                                onClick={() => open(undefined, true)}
                            >
                                {t.discoverService}
                            </Button>
                            <Button disabled={busy} onClick={() => open()}>
                                {t.registerService}
                            </Button>
                        </>
                    )}
                </div>
            </div>
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
            {notice && (
                <p role="status" className="text-sm">
                    {t[notice]}
                </p>
            )}
            {pollError && (
                <p role="alert" className="text-sm text-destructive">
                    {t.readFailed}
                </p>
            )}
            <Tabs defaultValue="registry">
                <TabsList className="h-auto max-w-full flex-wrap">
                    <TabsTrigger value="registry">{t.registry}</TabsTrigger>
                    <TabsTrigger value="status">{t.runtime}</TabsTrigger>
                    <TabsTrigger value="manifests">
                        {t.declarations}
                    </TabsTrigger>
                    <TabsTrigger value="events">{t.events}</TabsTrigger>
                    <TabsTrigger value="federation">{t.federation}</TabsTrigger>
                </TabsList>
                <TabsContent value="registry">
                    <Card>
                        <CardHeader>
                            <CardTitle>{t.registry}</CardTitle>
                        </CardHeader>
                        <CardContent>
                            <div className="overflow-x-auto rounded-md border">
                                <Table>
                                    <TableHeader>
                                        <TableRow>
                                            <TableHead>{t.service}</TableHead>
                                            <TableHead>
                                                Scope / Gateway
                                            </TableHead>
                                            <TableHead>{t.entry}</TableHead>
                                            <TableHead>
                                                {t.trustAndGrants}
                                            </TableHead>
                                            <TableHead>{t.install}</TableHead>
                                            <TableHead>{t.status}</TableHead>
                                            {canWrite && (
                                                <TableHead>
                                                    {t.actions}
                                                </TableHead>
                                            )}
                                        </TableRow>
                                    </TableHeader>
                                    <TableBody>
                                        {data.entries.map((row) => (
                                            <TableRow
                                                key={row.key}
                                                data-testid={`service-row-${row.key}`}
                                            >
                                                <TableCell>
                                                    <span className="block font-medium">
                                                        {row.name}
                                                    </span>
                                                    <code className="text-xs text-muted-foreground">
                                                        {row.key}
                                                    </code>
                                                    {row.builtin && (
                                                        <Badge
                                                            variant="outline"
                                                            className="ml-2"
                                                        >
                                                            {t.builtIn}
                                                        </Badge>
                                                    )}
                                                </TableCell>
                                                <TableCell>
                                                    <span className="block text-sm">
                                                        {row.scope || "—"} · v
                                                        {row.gatewayConfigVersion ||
                                                            1}
                                                    </span>
                                                    <span className="text-xs text-muted-foreground">
                                                        {row.baseUrl}
                                                    </span>
                                                </TableCell>
                                                <TableCell>
                                                    {row.entryType || "none"}
                                                    <span className="block text-xs text-muted-foreground">
                                                        {row.menuTitle ||
                                                            row.parentKey ||
                                                            row.pathPattern}
                                                    </span>
                                                </TableCell>
                                                <TableCell>
                                                    <span className="block text-xs">
                                                        {row.trustLevel}
                                                    </span>
                                                    <span className="text-xs text-muted-foreground">
                                                        {row.grants?.join(
                                                            ", ",
                                                        ) || "—"}
                                                    </span>
                                                </TableCell>
                                                <TableCell
                                                    title={row.installError}
                                                >
                                                    <Badge
                                                        variant={
                                                            row.installStatus ===
                                                            "failed"
                                                                ? "destructive"
                                                                : "outline"
                                                        }
                                                    >
                                                        {row.installStatus ||
                                                            "not_declared"}
                                                    </Badge>
                                                </TableCell>
                                                <TableCell>
                                                    {row.enabled !== false
                                                        ? t.enabled
                                                        : t.disabled}
                                                </TableCell>
                                                {canWrite && (
                                                    <TableCell>
                                                        <div className="flex flex-wrap gap-2">
                                                            <Button
                                                                variant="outline"
                                                                size="sm"
                                                                disabled={
                                                                    busy ||
                                                                    row.builtin
                                                                }
                                                                onClick={() =>
                                                                    open(row)
                                                                }
                                                            >
                                                                {t.edit}
                                                            </Button>
                                                            <Button
                                                                variant="ghost"
                                                                size="sm"
                                                                disabled={
                                                                    busy ||
                                                                    row.builtin
                                                                }
                                                                onClick={() =>
                                                                    confirm(
                                                                        t.changeServiceAvailability,
                                                                        () =>
                                                                            request(
                                                                                `services/${row.key}`,
                                                                                "PUT",
                                                                                {
                                                                                    ...editable(
                                                                                        row,
                                                                                    ),
                                                                                    enabled:
                                                                                        row.enabled ===
                                                                                        false,
                                                                                },
                                                                            ),
                                                                        row.key,
                                                                    )
                                                                }
                                                            >
                                                                {row.enabled !==
                                                                false
                                                                    ? t.disable
                                                                    : t.enable}
                                                            </Button>
                                                            <Button
                                                                variant="ghost"
                                                                size="sm"
                                                                disabled={
                                                                    busy ||
                                                                    row.builtin ||
                                                                    !row.scope
                                                                }
                                                                onClick={() =>
                                                                    confirm(
                                                                        t.rollBackGatewayConfiguration,
                                                                        () =>
                                                                            request(
                                                                                `services/${row.key}/gateway/rollback`,
                                                                                "POST",
                                                                                baseline(row),
                                                                            ),
                                                                        row.key,
                                                                    )
                                                                }
                                                            >
                                                                {t.rollback}
                                                            </Button>
                                                            {row.installStatus ===
                                                                "failed" && (
                                                                <Button
                                                                    variant="outline"
                                                                    size="sm"
                                                                    disabled={
                                                                        busy
                                                                    }
                                                                    onClick={() =>
                                                                        confirm(
                                                                            t.retryInstallation,
                                                                            () =>
                                                                                request(
                                                                                    `services/${row.key}/install/retry`,
                                                                                    "POST",
                                                                                ),
                                                                        )
                                                                    }
                                                                >
                                                                    {
                                                                        t.retryInstallation
                                                                    }
                                                                </Button>
                                                            )}
                                                            <Button
                                                                variant="ghost"
                                                                size="sm"
                                                                disabled={
                                                                    busy ||
                                                                    row.builtin
                                                                }
                                                                onClick={() =>
                                                                    confirm(
                                                                        t.removeServiceRegistration,
                                                                        () =>
                                                                            request(
                                                                                `services/${row.key}`,
                                                                                "DELETE",
                                                                                baseline(row),
                                                                            ),
                                                                        row.key,
                                                                    )
                                                                }
                                                            >
                                                                {t.remove}
                                                            </Button>
                                                        </div>
                                                    </TableCell>
                                                )}
                                            </TableRow>
                                        ))}
                                    </TableBody>
                                </Table>
                            </div>
                        </CardContent>
                    </Card>
                </TabsContent>
                <TabsContent value="status" className="space-y-4">
                    <p className="text-sm text-muted-foreground">
                        {
                            t.refreshesEvery10SecondsHealthAndDeclarationStatusAreSeparate
                        }
                    </p>
                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                        {data.statuses.map((row) => (
                            <Card
                                key={row.key}
                                data-testid={`service-status-${row.key}`}
                            >
                                <CardHeader>
                                    <CardTitle className="flex items-center justify-between gap-2 text-base">
                                        {row.name}
                                        <Badge
                                            variant={
                                                row.ok
                                                    ? "outline"
                                                    : "destructive"
                                            }
                                        >
                                            {row.ok ? t.healthy : t.unavailable}
                                        </Badge>
                                    </CardTitle>
                                </CardHeader>
                                <CardContent className="space-y-3 text-sm">
                                    <p className="break-all text-muted-foreground">
                                        {row.baseUrl}
                                    </p>
                                    <dl className="grid grid-cols-2 gap-3">
                                        <div>
                                            <dt className="text-muted-foreground">
                                                {t.latency}
                                            </dt>
                                            <dd>{row.latencyMs ?? "—"} ms</dd>
                                        </div>
                                        <div>
                                            <dt className="text-muted-foreground">
                                                RSS
                                            </dt>
                                            <dd>
                                                {metric(
                                                    row.metrics,
                                                    "memory.rssMB",
                                                )}{" "}
                                                MB
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-muted-foreground">
                                                {t.uptime}
                                            </dt>
                                            <dd>
                                                {metric(row.metrics, "uptime")}{" "}
                                                s
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-muted-foreground">
                                                Event loop p99
                                            </dt>
                                            <dd>
                                                {metric(
                                                    row.metrics,
                                                    "eventLoop.p99",
                                                )}{" "}
                                                ms
                                            </dd>
                                        </div>
                                        <div>
                                            <dt className="text-muted-foreground">
                                                {t.recentRequests}
                                            </dt>
                                            <dd>
                                                {metric(
                                                    row.metrics,
                                                    "requests.lastMinute.count",
                                                )}
                                            </dd>
                                        </div>
                                    </dl>
                                    {Boolean(row.error) && (
                                        <p className="text-destructive">
                                            {row.error}
                                        </p>
                                    )}
                                    <p className="text-xs text-muted-foreground">
                                        {new Date(row.checkedAt).toLocaleString(
                                            locale,
                                        )}
                                    </p>
                                </CardContent>
                            </Card>
                        ))}
                    </div>
                </TabsContent>
                <TabsContent value="manifests" className="space-y-4">
                    {data.manifests.map((row) => (
                        <Card
                            key={String(row.key)}
                            data-testid={`service-manifest-${row.key}`}
                        >
                            <CardHeader>
                                <CardTitle className="flex flex-wrap justify-between gap-2 text-base">
                                    {String(row.key)}
                                    <Badge
                                        variant={
                                            row.error
                                                ? "destructive"
                                                : "outline"
                                        }
                                    >
                                        {row.hasManifest
                                            ? t.declared
                                            : t.notDeclared}
                                    </Badge>
                                </CardTitle>
                            </CardHeader>
                            <CardContent className="space-y-3 text-sm">
                                <p>
                                    v{String(row.manifestVersion ?? "—")} ·{" "}
                                    {String(row.fingerprint || "").slice(0, 12)}
                                </p>
                                {Boolean(row.error) && (
                                    <p className="text-destructive">
                                        {String(row.error)}
                                    </p>
                                )}
                                <p className="text-xs text-muted-foreground">
                                    {String(
                                        row.fetchedAt || row.failedAt || "—",
                                    )}
                                </p>
                                {Array.isArray(row.resources) && (
                                    <p>
                                        {row.resources
                                            .map(
                                                (r: any) =>
                                                    `${
                                                        r.resource
                                                    }: ${r.actions.join(", ")}`,
                                            )
                                            .join(" · ")}
                                    </p>
                                )}
                                {Array.isArray(row.ignoredFields) &&
                                    row.ignoredFields.length > 0 && (
                                        <details>
                                            <summary>
                                                {t.ignoredAuthorityFields}
                                            </summary>
                                            <pre className="overflow-auto whitespace-pre-wrap text-xs">
                                                {JSON.stringify(
                                                    row.ignoredFields,
                                                    null,
                                                    2,
                                                )}
                                            </pre>
                                        </details>
                                    )}
                                {Boolean(row.pending) && (
                                    <>
                                        <p className="font-medium">
                                            {t.pendingChanges}
                                        </p>
                                        <pre className="overflow-auto whitespace-pre-wrap text-xs">
                                            {JSON.stringify(
                                                row.pendingFields,
                                                null,
                                                2,
                                            )}
                                        </pre>
                                        {canWrite && (
                                            <div className="flex gap-2">
                                                <Button
                                                    size="sm"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        confirm(
                                                            t.approveDeclarationChanges,
                                                            () =>
                                                                request(
                                                                    `services/${row.key}/manifest/approve`,
                                                                    "POST",
                                                                    { expectedServiceId: row.id, expectedRevision: row.configurationRevision, expectedFingerprint: row.pendingFingerprint },
                                                                ),
                                                        )
                                                    }
                                                >
                                                    {t.approve}
                                                </Button>
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    disabled={busy}
                                                    onClick={() =>
                                                        confirm(
                                                            t.rejectDeclarationChanges,
                                                            () =>
                                                                request(
                                                                    `services/${row.key}/manifest/reject`,
                                                                    "POST",
                                                                    { expectedServiceId: row.id, expectedRevision: row.configurationRevision, expectedFingerprint: row.pendingFingerprint },
                                                                ),
                                                        )
                                                    }
                                                >
                                                    {t.reject}
                                                </Button>
                                            </div>
                                        )}
                                    </>
                                )}
                            </CardContent>
                        </Card>
                    ))}
                </TabsContent>
                <TabsContent value="events">
                    <Card>
                        <CardHeader>
                            <CardTitle>{t.recentEvents}</CardTitle>
                        </CardHeader>
                        <CardContent className="space-y-3">
                            {data.events.map((row) => (
                                <div
                                    key={String(row.id)}
                                    className="rounded-md border p-3"
                                >
                                    <p className="text-sm">
                                        {String(row.type)} ·{" "}
                                        {String(row.source)} ·{" "}
                                        {String(row.by || "")}
                                    </p>
                                    <p className="text-xs text-muted-foreground">
                                        {String(row.createdAt)}
                                    </p>
                                    <details>
                                        <summary className="text-xs">
                                            {t.details}
                                        </summary>
                                        <pre className="overflow-auto whitespace-pre-wrap text-xs">
                                            {JSON.stringify(
                                                row.payload,
                                                null,
                                                2,
                                            )}
                                        </pre>
                                    </details>
                                </div>
                            ))}
                            {!data.events.length && (
                                <p className="text-sm text-muted-foreground">
                                    {t.noEvents}
                                </p>
                            )}
                        </CardContent>
                    </Card>
                </TabsContent>
                <TabsContent value="federation"><FederationManager canWrite={canWrite} locale={locale} services={data.entries} /></TabsContent>
            </Tabs>
            <Dialog
                open={!!draft}
                onOpenChange={(open) => !open && !busy && setDraft(null)}
            >
                <DialogContent className="max-h-[85vh] overflow-y-auto w-[min(92vw,42rem)]">
                    <DialogHeader>
                        <DialogTitle>
                            {draft?.simple
                                ? t.discoverService
                                : t.serviceRegistration}
                        </DialogTitle>
                        <DialogDescription>
                            {
                                t.userPermissionsCodeTrustAndServiceGrantsAreSeparateBuiltInServicesAreConfiguredAtDeployment
                            }
                        </DialogDescription>
                    </DialogHeader>
                    {draft && (
                        <form
                            className="space-y-4"
                            onSubmit={(e) => {
                                e.preventDefault();
                                void run(async () => {
                                    if (
                                        !/^[a-z][a-z0-9-]{0,49}$/.test(
                                            draft.data.key,
                                        )
                                    )
                                        throw new Error(
                                            t.serviceKeyMustBeALowercaseSlug,
                                        );
                                    const url = new URL(draft.data.baseUrl);
                                    if (
                                        !["http:", "https:"].includes(
                                            url.protocol,
                                        ) ||
                                        url.username ||
                                        url.password
                                    )
                                        throw new Error(t.invalidServiceUrl);
                                    if (
                                        !draft.editing &&
                                        data.entries.some(
                                            (r) => r.key === draft.data.key,
                                        )
                                    )
                                        throw new Error(
                                            t.serviceKeyAlreadyExists,
                                        );
                                    if (draft.simple) {
                                        await request(
                                            "services/discover",
                                            "POST",
                                            {
                                                key: draft.data.key,
                                                baseUrl: draft.data.baseUrl,
                                            },
                                        );
                                        setNotice("discovered");
                                    } else {
                                        const codes = lines(draft.permissions);
                                        const primary =
                                            draft.data.permCode?.trim() || null;
                                        const body = {
                                            ...editable(draft.data),
                                            gatewayTargets: JSON.parse(
                                                draft.targets || "{}",
                                            ),
                                            permCode: primary,
                                            permCodes: codes.length
                                                ? codes
                                                : primary
                                                ? [primary]
                                                : null,
                                            grants: lines(draft.grants),
                                        };
                                        await request(
                                            draft.editing
                                                ? `services/${draft.data.key}`
                                                : "services",
                                            draft.editing ? "PUT" : "POST",
                                            {
                                                ...body,
                                                ...(draft.editing
                                                    ? {}
                                                    : { key: draft.data.key }),
                                            },
                                        );
                                        setNotice("saved");
                                    }
                                    setDraft(null);
                                    await refresh();
                                });
                            }}
                        >
                            {textField("key", t.serviceKey)}
                            {textField("baseUrl", t.serviceApiRoot, "url")}
                            {!draft.simple && (
                                <>
                                    <div className="grid gap-4 sm:grid-cols-2">
                                        {textField("name", t.serviceName)}
                                        {textField("scope", "Gateway scope")}
                                        {textField(
                                            "permCode",
                                            locale === "zh-CN"
                                                ? text(
                                                      "admin.ui.primaryentrypermission",
                                                  )
                                                : "Primary entry permission",
                                        )}

                                        {textField("healthPath", t.healthPath)}
                                        {textField(
                                            "metricsPath",
                                            t.metricsPath,
                                        )}
                                        {textField(
                                            "toolsPath",
                                            t.toolCatalogPath,
                                        )}
                                        {textField(
                                            "parentKey",
                                            t.parentEntryKey,
                                        )}
                                        {textField("menuTitle", t.menuTitle)}
                                        {textField("menuIcon", t.menuIcon)}
                                    </div>
                                    <Label>{t.entryType}</Label>
                                    <Select
                                        disabled={busy}
                                        value={draft.data.entryType || "none"}
                                        onValueChange={(entryType) =>
                                            setDraft({
                                                ...draft,
                                                data: {
                                                    ...draft.data,
                                                    entryType:
                                                        entryType as ServiceEntry["entryType"],
                                                },
                                            })
                                        }
                                    >
                                        <SelectTrigger aria-label={t.entryType}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="none">
                                                {t.noEntry}
                                            </SelectItem>
                                            <SelectItem value="embed">
                                                {t.embeddedAdmin}
                                            </SelectItem>
                                            <SelectItem value="zone">
                                                {t.frontendZone}
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                    {draft.data.entryType === "embed" &&
                                        textField("embedUrl", t.adminEntryUrl)}
                                    {draft.data.entryType === "zone" && (
                                        <div className="space-y-2">
                                            {textField("pathPattern", t.pagePrefix)}
                                            <p className="text-xs text-muted-foreground">
                                                {t.patternHint}
                                            </p>
                                            {(() => {
                                                const pattern =
                                                    draft.data.pathPattern?.trim() ||
                                                    "";
                                                if (!pattern) return null;
                                                const invalid =
                                                    !parseRoutePattern(pattern);
                                                const reservedRoot =
                                                    isReservedRootedPattern(
                                                        pattern,
                                                    );
                                                const shadowed =
                                                    data.entries.filter(
                                                        (row) =>
                                                            row.key !==
                                                                draft.data
                                                                    .key &&
                                                            row.pathPattern &&
                                                            routePatternsOverlap(
                                                                pattern,
                                                                row.pathPattern,
                                                            ),
                                                    );
                                                return (
                                                    <>
                                                        {invalid && (
                                                            <p className="text-xs text-destructive">
                                                                {
                                                                    t.patternHint
                                                                }
                                                            </p>
                                                        )}
                                                        {reservedRoot && (
                                                            <p className="text-xs text-destructive">
                                                                {
                                                                    t.patternReserved
                                                                }{" "}
                                                                {reservedRoot}
                                                            </p>
                                                        )}
                                                        {shadowed.length >
                                                            0 && (
                                                            <p className="text-xs text-amber-600">
                                                                {
                                                                    t.shadowWarning
                                                                }{" "}
                                                                {shadowed
                                                                    .map(
                                                                        (
                                                                            row,
                                                                        ) =>
                                                                            `${row.key}(${row.pathPattern})`,
                                                                    )
                                                                    .join(
                                                                        ", ",
                                                                    )}
                                                            </p>
                                                        )}
                                                    </>
                                                );
                                            })()}
                                            <div className="space-y-1">
                                                <Input
                                                    disabled={busy}
                                                    aria-label={t.routeProbe}
                                                    placeholder={t.routeProbe}
                                                    value={probePath}
                                                    onChange={(e) =>
                                                        setProbePath(
                                                            e.target.value,
                                                        )
                                                    }
                                                />
                                                {probePath
                                                    .trim()
                                                    .startsWith("/") && (
                                                    <p className="text-xs text-muted-foreground">
                                                        {(() => {
                                                            const simulation =
                                                                simulateRouteMatch(
                                                                    probePath.trim(),
                                                                    [
                                                                        ...data.entries
                                                                            .filter(
                                                                                (
                                                                                    row,
                                                                                ) =>
                                                                                    row.key !==
                                                                                    draft
                                                                                        .data
                                                                                        .key,
                                                                            )
                                                                            .map(
                                                                                (
                                                                                    row,
                                                                                ) =>
                                                                                    ({
                                                                                        key: row.key,
                                                                                        pathPattern:
                                                                                            row.pathPattern ??
                                                                                            "",
                                                                                    }),
                                                                            ),
                                                                        {
                                                                            key:
                                                                                draft
                                                                                    .data
                                                                                    .key ||
                                                                                "(draft)",
                                                                            pathPattern:
                                                                                draft
                                                                                    .data
                                                                                    .pathPattern ??
                                                                                "",
                                                                        },
                                                                    ].filter(
                                                                        (
                                                                            row,
                                                                        ) =>
                                                                            row.pathPattern,
                                                                    ),
                                                                );
                                                            if (
                                                                simulation.reserved
                                                            )
                                                                return `${t.probeReserved}: ${simulation.reserved}`;
                                                            if (
                                                                !simulation.matchedKey
                                                            )
                                                                return t.probeNone;
                                                            return `${t.probeMatched}: ${simulation.matchedKey}(${simulation.matchedPattern}${simulation.viaAsset ? " -static" : ""})`;
                                                        })()}
                                                    </p>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                    <Label>{t.codeTrust}</Label>
                                    <Select
                                        disabled={busy}
                                        value={
                                            draft.data.trustLevel ||
                                            "third-party"
                                        }
                                        onValueChange={(trustLevel) =>
                                            setDraft({
                                                ...draft,
                                                data: {
                                                    ...draft.data,
                                                    trustLevel,
                                                },
                                            })
                                        }
                                    >
                                        <SelectTrigger aria-label={t.codeTrust}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="first-party">
                                                first-party
                                            </SelectItem>
                                            <SelectItem value="second-party">
                                                second-party
                                            </SelectItem>
                                            <SelectItem value="third-party">
                                                third-party
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <div className="space-y-2">
                                        <Label htmlFor="service-permissions">
                                            {t.entryPermissionsOnePerLine}
                                        </Label>
                                        <Textarea
                                            disabled={busy}
                                            id="service-permissions"
                                            value={draft.permissions}
                                            onChange={(e) =>
                                                setDraft({
                                                    ...draft,
                                                    permissions: e.target.value,
                                                })
                                            }
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="service-grants">
                                            {t.serviceGrantsOnePerLine}
                                        </Label>
                                        <Textarea
                                            disabled={busy}
                                            id="service-grants"
                                            value={draft.grants}
                                            onChange={(e) =>
                                                setDraft({
                                                    ...draft,
                                                    grants: e.target.value,
                                                })
                                            }
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="service-targets">
                                            Gateway targets (JSON)
                                        </Label>
                                        <Textarea
                                            disabled={busy}
                                            id="service-targets"
                                            rows={6}
                                            value={draft.targets}
                                            onChange={(e) =>
                                                setDraft({
                                                    ...draft,
                                                    targets: e.target.value,
                                                })
                                            }
                                        />
                                    </div>
                                    <label className="flex gap-2 text-sm">
                                        <Checkbox
                                            disabled={busy}
                                            checked={
                                                draft.data.enabled !== false
                                            }
                                            onCheckedChange={(checked) =>
                                                setDraft({
                                                    ...draft,
                                                    data: {
                                                        ...draft.data,
                                                        enabled:
                                                            checked === true,
                                                    },
                                                })
                                            }
                                        />
                                        {t.enabled}
                                    </label>
                                </>
                            )}
                            {error && (
                                <p
                                    role="alert"
                                    className="text-sm text-destructive"
                                >
                                    {error}
                                </p>
                            )}
                            <DialogFooter>
                                <Button
                                    variant="outline"
                                    type="button"
                                    disabled={busy}
                                    onClick={() => setDraft(null)}
                                >
                                    {t.cancel}
                                </Button>
                                <Button disabled={busy}>{t.saveService}</Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!confirmation}
                onOpenChange={(open) => !open && !busy && setConfirmation(null)}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{confirmation?.title}</DialogTitle>
                        <DialogDescription>
                            {
                                t.thisChangesServiceRoutingOrAvailableCapabilitiesConfirmToContinue
                            }
                        </DialogDescription>
                    </DialogHeader>
                    {error && <p role="alert">{error}</p>}
                    {confirmation?.impactKey && (
                        <section aria-label={t.impactTitle} className="space-y-2 rounded-md border p-3 text-sm">
                            <h3 className="font-medium">{t.impactTitle}</h3>
                            <p className="text-xs text-muted-foreground">{t.impactHint}</p>
                            {impact?.state === "loading" && <p className="text-muted-foreground">{t.impactLoading}</p>}
                            {impact?.state === "unavailable" && <p role="alert" className="text-muted-foreground">{t.impactUnavailable}</p>}
                            {impact?.state === "ready" && (
                                <div className="space-y-2">
                                    {!impact.referencedBy.applications.length && !impact.referencedBy.gatewayReferences.length && (
                                        <p className="text-muted-foreground">{t.impactNone}</p>
                                    )}
                                    {impact.referencedBy.applications.length > 0 && (
                                        <div>
                                            <p className="text-xs font-medium text-muted-foreground">{t.impactApplications}</p>
                                            <div className="mt-1 flex flex-wrap gap-2">
                                                {impact.referencedBy.applications.map((app) => (
                                                    <Badge key={app.appId} variant="secondary">
                                                        {app.name} · {app.appId}（{app.relation}）
                                                    </Badge>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    {impact.referencedBy.gatewayReferences.length > 0 && (
                                        <div>
                                            <p className="text-xs font-medium text-muted-foreground">{t.impactGateway}</p>
                                            <div className="mt-1 flex flex-wrap gap-2">
                                                {impact.referencedBy.gatewayReferences.map((ref) => (
                                                    <Badge key={ref.key} variant="secondary">
                                                        {ref.name} · {ref.key}（{ref.planes.join("/")}）
                                                    </Badge>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    <p className="text-xs text-muted-foreground">{impact.checkedAt}</p>
                                </div>
                            )}
                        </section>
                    )}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => setConfirmation(null)}
                        >
                            {t.cancel}
                        </Button>
                        <Button
                            disabled={busy}
                            onClick={() =>
                                run(async () => {
                                    const result = await confirmation?.action();
                                    await refresh();
                                    setConfirmation(null);
                                    setNotice(
                                        result &&
                                            typeof result === "object" &&
                                            "rolledBack" in result &&
                                            result.rolledBack === false
                                            ? "rollbackUnavailable"
                                            : "done",
                                    );
                                })
                            }
                        >
                            {t.confirm}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
