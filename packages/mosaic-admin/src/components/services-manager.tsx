"use client";
import { FederationManager } from './federation-manager';
import { ApplicationDeclarationDetails } from './application-declarations-manager';
import { ApplicationRuntime, ServiceMounts } from './application-runtime';
import { useInterfaceText } from "@/components/providers";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Blocks, ChevronDown, Ellipsis, Plus, Route, Search, Server } from "lucide-react";
import { Collapsible } from "radix-ui";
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
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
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
import Link from "next/link";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { declarationError, declarationLabel, type ApplicationDeclaration, type ServiceImpact } from "@/lib/service-workspace-contract";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonRegion, SkeletonRows } from "@/components/ui/skeleton";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import { serviceDestinations, serviceTrustLevel, serviceTrustLevels, ServiceBuiltIn, ServiceDetailsProvider, ServiceFieldTip, ServiceRouting, ServiceTrust } from "./service-directory-details";
import { defaultServiceListView, ServiceListToolbar, type HealthStatus, type IntegrationStatus } from "./service-list-toolbar";
import { matches } from "@mosaic-base/permission";
import { EntityIcon } from "@/components/ui/entity-icon";
import { IconPicker } from "@/components/ui/icon-picker";
import { PublicTextInput } from "@/components/content-reference-field";
import zhMessages from "@/lib/messages/zh-CN.json";
import enMessages from "@/lib/messages/en-US.json";
import type { ServiceEntry, ServiceStatus, ServiceWorkspace } from "@/lib/service-management";
import { parseRoutePattern, isPrimaryRendererAssetRootedPattern, isReservedRootedPattern, routePatternsOverlap, simulateRouteMatch } from "@mosaic-base/common";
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
    return typeof value === "number" ? value : null;
};
type Draft = {
    data: ServiceEntry;
    editing: boolean;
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
            "portalVisibility",
            "parentKey",
            "menuTitle",
            "menuTitleReference",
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
const canEditService = (s: ServiceEntry) => !s.builtin && !s.declarationManaged;
const canRetryInstall = (s: ServiceEntry) => !s.builtin && s.installStatus === "failed";

function DetailsTrigger({ show, hide }: { show: string; hide: string }) {
    return (
        <Collapsible.Trigger asChild>
            <Button type="button" size="sm" variant="outline" className="group">
                <span className="group-data-[state=open]:hidden">{show}</span>
                <span className="hidden group-data-[state=open]:inline">{hide}</span>
                <ChevronDown aria-hidden="true" className="size-4 group-data-[state=open]:rotate-180" />
            </Button>
        </Collapsible.Trigger>
    );
}

function DetailsPayload({ value }: { value: unknown }) {
    return (
        <Collapsible.Content className="min-w-0">
            <pre className="mt-3 max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md border bg-muted/40 p-3 font-mono text-xs leading-relaxed">{JSON.stringify(value, null, 2)}</pre>
        </Collapsible.Content>
    );
}

function eventTime(value: string, locale: string) {
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? value : new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "UTC",
    }).format(date) + " UTC";
}

export function ServicesManager({
    initial,
    canWrite,
    canApproveEsmApp,
    mfPermissions,
    locale,
    selectedKey,
}: {
    initial: ServiceWorkspace;
    canWrite: boolean;
    canApproveEsmApp: boolean;
    mfPermissions: string[];
    selectedKey?: string;
    locale: string;
}) {
    const text = useInterfaceText();
    const messages = locale === "zh-CN" ? zhMessages : enMessages;
    const t = messages.serviceUi;
    const fieldTips: Partial<Record<keyof ServiceEntry, string>> = messages.serviceFieldTips;
    const zh = locale === "zh-CN";
    const canReadMf = mfPermissions.some(permission => matches(permission, "platform:mf:read"));
    const [listView, setListView] = useState(defaultServiceListView);
    const [selection, setSelection] = useState<{ id?: number; key: string } | null>(() => {
        const selected = selectedKey ? initial.entries.find(row => row.key === selectedKey && row.declarationOwnerId == null) : undefined;
        return selected ? { id: selected.id, key: selected.key } : null;
    });
    const canReadDeployments = mfPermissions.some(permission => matches(permission, "platform:deploy:read"));
    const detailTitleRef = useRef<HTMLHeadingElement>(null);
    const [editingDeclaration, setEditingDeclaration] = useState(false);
    const [menuDraft, setMenuDraft] = useState<{ row: ServiceEntry; text: string; reference: ServiceEntry["menuTitleReference"] }>();
    const [originDraft, setOriginDraft] = useState<{ origin: string; source?: ApplicationDeclaration } | null>(null);
    const [data, setData] = useState(initial),
        [draft, setDraft] = useState<Draft | null>(null),
        [busy, setBusy] = useState(false),
        [error, setError] = useState(""),
        [notice, setNotice] = useState<
            "saved" | "done" | "rollbackUnavailable" | "reopened" | null
        >(null);
    const [pollError, setPollError] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [probePath, setProbePath] = useState("");
    const busyRef = useRef(false),
        generationRef = useRef(0);
    const [confirmation, setConfirmation] = useState<{
        title: string;
        action: () => Promise<unknown>;
        impactKey?: string;
        description?: string;
        removing?: boolean;
        details?: ReactNode;
        blocked?: boolean;
    } | null>(null);
    const [impact, setImpact] = useState<
        | { state: "loading" }
        | { state: "unavailable" }
        | ({ state: "ready" } & ServiceImpact)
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
        if (r.status === 409) {
            if (result?.message === "APPLICATION_ORIGIN_ALREADY_REGISTERED") throw new Error(t.applicationOriginAlreadyRegistered);
            if (path.startsWith("application-declarations") && typeof result?.message === "string" &&
                /^(?:MF_NAMESPACE_CONFLICT|APPLICATION_(?:MANUAL_ENTRY_EXISTS|KEY_IN_USE|ORIGIN_IN_USE|KEY_CHANGED|DIRECTORY_REFERENCED|DISABLE_BEFORE_REMOVAL|DEPLOYMENT_IN_PROGRESS))$/.test(result.message))
                throw new Error(declarationError(result.message, zh));
            throw new Error(text("admin.applications.conflict"));
        }
        if (!r.ok || !parsed)
            throw new Error(result?.message ? declarationError(result.message, zh) : t.actionFailedTryAgain);
        return result;
    }
    async function readWorkspace(): Promise<ServiceWorkspace> {
        const [entries, statuses, manifests, events, declarations, mfRegistry] = await Promise.all([
            request<ServiceWorkspace["entries"]>("services"),
            request<ServiceWorkspace["statuses"]>("services/status"),
            request<ServiceWorkspace["manifests"]>("services/manifests"),
            request<ServiceWorkspace["events"]>("events?limit=30"),
            request<ServiceWorkspace["declarations"]>("application-declarations"),
            canReadMf ? request<ServiceWorkspace["mfRegistry"]>("mf/registry").catch(() => null) : null,
        ]);
        return { entries, statuses, manifests, events, declarations, mfRegistry };
    }
    async function refresh() {
        generationRef.current++;
        setData(await readWorkspace());
        setPollError(false);
    }
    useEffect(() => {
        let active = true, running = false;
        const timer = setInterval(async () => {
            if (running || document.hidden || busyRef.current) return;
            running = true;
            const generation = generationRef.current;
            try {
                const next = await readWorkspace();
                if (
                    active &&
                    generation === generationRef.current &&
                    !busyRef.current
                ) {
                    setData(next);
                    setPollError(false);
                }
            } catch {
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
    }, [locale, canReadMf]);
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
    function open(row?: ServiceEntry, origin = "") {
        setError("");
        setDraft({
            data: row
                ? { ...row }
                : {
                      key: "",
                      name: "",
                      baseUrl: origin,
                      entryType: "none",
                      enabled: true,
                      trustLevel: "third-party",
                      healthPath: "/health",
                  },
            editing: !!row,
            targets: JSON.stringify(row?.gatewayTargets || {}, null, 2),
            permissions: (row?.permCodes || []).join("\n"),
            grants: (row?.grants || []).join("\n"),
        });
    }
    function confirm(title: string, action: () => Promise<unknown>, impactKey?: string, description?: string, removing = false) {
        setError("");
        setConfirmation({ title, action, impactKey, description, removing });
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
        request<ServiceImpact>(`services/${confirmation.impactKey}/impact`)
            .then((value) => {
                if (active) setImpact({ state: "ready", ...value });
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
                <div className="flex items-center gap-1">
                    <Label htmlFor={`service-${key}`}>{label}</Label>
                    {fieldTips[key] && <ServiceFieldTip label={label}>{fieldTips[key]}</ServiceFieldTip>}
                </div>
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
    const installLabels = new Map([
        ["pending", t.installPending],
        ["in_progress", t.installInProgress],
        ["installed", t.installSucceeded],
        ["failed", t.installFailed],
    ]);
    const byKey = new Map(data.entries.map(row => [row.key, row]));
    const routeOwner = (row: ServiceEntry) => {
        if (row.declarationOwnerId != null) return row.declarationOwnerId;
        const target = row.pageTargetServiceKey && byKey.get(row.pageTargetServiceKey);
        return target && target.declarationOwnerId == null && !target.pageTargetServiceKey ? target.id : undefined;
    };
    const serviceRows: ServiceEntry[] = [];
    const ownedRoutes = new Map<number, ServiceEntry[]>();
    for (const row of data.entries) {
        const owner = routeOwner(row);
        if (owner == null) {
            serviceRows.push(row);
            continue;
        }
        const routes = ownedRoutes.get(owner) ?? [];
        routes.push(row);
        ownedRoutes.set(owner, routes);
    }
    const childrenOf = (row: ServiceEntry) => row.id == null ? [] : ownedRoutes.get(row.id) ?? [];
    const routesFor = (row: ServiceEntry) => [row, ...childrenOf(row)]
        .filter(route => serviceDestinations(route, t).length > 0);
    const statuses = new Map(data.statuses.map(status => [status.key, status]));
    const declarations = new Map(data.declarations.map(row => [row.serviceId, row]));
    const manifests = new Map(data.manifests.map(row => [row.key, row]));
    const declarationFor = (row: ServiceEntry) => row.id == null ? undefined : declarations.get(row.id);
    const statusFor = (row: ServiceEntry) => {
        const status = statuses.get(row.key);
        return status?.baseUrl === row.baseUrl ? status : undefined;
    };
    const appKeyFor = (row: ServiceEntry) => {
        const declaration = declarationFor(row);
        return declaration?.activeDeclaration?.appKey ?? declaration?.candidate?.declaration.appKey ?? row.key;
    };
    const integrationFor = (row: ServiceEntry): IntegrationStatus => {
        if (row.enabled === false) return "disabled";
        const declaration = declarationFor(row);
        return declaration && !declaration.activeFingerprint ? "pending" : "enabled";
    };
    const healthFor = (row: ServiceEntry, status: ServiceStatus | undefined): HealthStatus | undefined =>
        row.enabled === false || row.pageTargetServiceKey ? undefined : !status ? "unprobed" : status.ok ? "healthy" : "unavailable";
    const query = listView.query.trim().toLocaleLowerCase(locale);
    const visibleRows = serviceRows.filter(row =>
        (!query || [row.name, row.key, appKeyFor(row), row.pathPattern ?? "", ...childrenOf(row).flatMap(route => [route.name, route.key, route.pathPattern ?? ""])].some(value => value.toLocaleLowerCase(locale).includes(query))) &&
        (listView.trust === "all" || serviceTrustLevel(row) === listView.trust) &&
        (listView.integration === "all" || integrationFor(row) === listView.integration) &&
        (listView.health === "all" || healthFor(row, statusFor(row)) === listView.health));
    if (listView.sort !== "default") {
        const byName = new Intl.Collator(locale, { numeric: true, sensitivity: "base" });
        visibleRows.sort((a, b) => {
            if (listView.sort === "trust") {
                const trustOrder = serviceTrustLevels.indexOf(serviceTrustLevel(a)) - serviceTrustLevels.indexOf(serviceTrustLevel(b));
                if (trustOrder) return trustOrder;
            }
            const nameOrder = byName.compare(a.name, b.name);
            return (listView.sort === "name-desc" ? -nameOrder : nameOrder) || byName.compare(a.key, b.key);
        });
    }
    const selected = data.entries.find(row => row.declarationOwnerId == null && row.id === selection?.id && row.key === selection?.key);
    const selectedTarget = selected?.pageTargetServiceKey ? byKey.get(selected.pageTargetServiceKey) : undefined;
    const selectedDeclaration = selected && declarationFor(selected);
    const lifecycle = messages.applicationRuntimeUi;
    const canRevokeMf = mfPermissions.some(permission => matches(permission, "platform:mf:grant"));
    const pageRows = selectedDeclaration?.activePageEntries?.filter(entry => !entry.portalAsset) ?? [];

    const selectedManifest = selected && !selected.pageTargetServiceKey && !selectedDeclaration && data.manifests.find(row =>
        row.key === selected.key && (row.hasManifest || row.pending || row.error));
    const selectedStatus = selected && statusFor(selected);
    const selectedEvents = selected ? data.events.filter(event => {
        const keys = [selected.key, ...childrenOf(selected).map(row => row.key)];
        const target = event.payload && typeof event.payload === "object" && "key" in event.payload ? event.payload.key : event.source;
        return typeof target === "string" && keys.includes(target);
    }) : [];
    const canEdit = (row: ServiceEntry) => canWrite && !row.builtin && (canEditService(row) || !!declarationFor(row));
    function select(row: ServiceEntry, edit = false) {
        setSelection({ key: row.key, id: row.id });
        setEditingDeclaration(edit);
        setError("");
    }
    function editService(row: ServiceEntry) {
        if (declarationFor(row)) select(row, true);
        else open(row);
    }
    function toggleAvailability(row: ServiceEntry) {
        const declaration = declarationFor(row);
        const enabled = row.enabled === false;
        confirm(enabled ? t.resumeIntegration : t.pauseIntegration,
            () => declaration
                ? request(`application-declarations/${row.key}/enabled`, "POST", { ...baseline(row), enabled })
                : request(`services/${row.key}`, "PUT", { ...editable(row), enabled }),
            row.key, enabled ? t.resumeIntegrationHint : t.pauseIntegrationHint);
    }
    function togglePages(row: ApplicationDeclaration, enabled: boolean) {
        confirm(enabled ? lifecycle.resumePages : lifecycle.pausePages,
            () => request(`application-declarations/${row.key}/pages/enabled`, "POST", {
                expectedServiceId: row.serviceId, expectedRevision: row.serviceRevision, enabled,
            }), undefined, enabled ? lifecycle.resumePagesHint : lifecycle.pausePagesHint);
    }
    function removeDeclaration(row: ApplicationDeclaration) {
        const copy = messages.applicationDeclarationUi;
        confirm(copy.remove, () => request(`application-declarations/${row.key}`, "DELETE", {
            expectedRevision: row.serviceRevision,
            expectedServiceId: row.serviceId,
            expectedSourceRevision: row.sourceRevision,
        }), row.key, [copy.removeHint, lifecycle.removeSourceHint, lifecycle.removePermissionsHint].join(" "), true);
    }
    const routeCount = (row: ServiceEntry) => routesFor(row).flatMap(route => serviceDestinations(route, t));
    function statusBadges(row: ServiceEntry, status?: ServiceStatus) {
        const declaration = declarationFor(row);
        const install = !row.pageTargetServiceKey && row.installStatus && installLabels.get(row.installStatus);
        const integration = integrationFor(row);
        const health = healthFor(row, status);
        return <div className="flex flex-wrap items-center gap-1.5">
            <Badge variant="outline">{integration === "enabled" ? t.integrationEnabled : integration === "pending" ? t.integrationPending : t.integrationDisabled}</Badge>
            {health && <Badge variant={health === "unavailable" ? "destructive" : "secondary"}
                className={health === "healthy" ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : undefined}>
                {health === "healthy" ? t.healthy : health === "unavailable" ? t.unavailable : t.noProbe}
            </Badge>}
            {row.enabled !== false && declaration && declaration.state !== "active" &&
                (declaration.activeFingerprint || declaration.state !== "pending") &&
                <span className="text-xs text-muted-foreground">{declarationLabel(declaration, zh)}</span>}
            {!row.pageTargetServiceKey && !declaration && !!manifests.get(row.key)?.error && <span className="text-xs text-muted-foreground">
                {t.declarationUnavailable}
            </span>}
            {install && <Badge variant={row.installStatus === "failed" ? "destructive" : "outline"}>{install}</Badge>}
        </div>;
    }
    return (
        <div className="space-y-6">
            <WorkspacePageHeading title={t.services} description={t.description} actions={
                <div className="flex flex-wrap gap-2">
                    <Button asChild variant="outline"><Link href="/services/domains"><Route aria-hidden="true" />{zh ? "域名映射" : "Domain mappings"}</Link></Button>
                    {canReadMf && <Button asChild variant="outline"><Link href="/services/mf"><Blocks aria-hidden="true" />{t.federation}</Link></Button>}
                    {canWrite && <Button id="service-add" disabled={busy} onClick={() => { setError(""); setOriginDraft({ origin: "" }); }}>
                        <Plus aria-hidden="true" />{t.addApplication}
                    </Button>}
                </div>
            } />
            {error && !selected && !draft && !confirmation && !originDraft && (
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
            <Card>
                <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle>{t.applicationList}</CardTitle>
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => {
                        setRefreshing(true);
                        try { await refresh(); } finally { setRefreshing(false); }
                    })}>{t.refresh}</Button>
                </CardHeader>
                <CardContent className="space-y-3">
                    {serviceRows.length > 0 &&
                        <ServiceListToolbar view={listView} onChange={setListView} shown={visibleRows.length} total={serviceRows.length} t={t} />}
                    {refreshing ? <SkeletonRegion label={text("admin.ui.loading")}><SkeletonRows /></SkeletonRegion>
                        : serviceRows.length === 0 ? <EmptyState icon={<Server />} title={t.noServices} />
                        : visibleRows.length === 0 ? <EmptyState icon={<Search />} title={t.noMatchingApplications} description={t.noMatchingApplicationsHint} /> : (
                        <div className="rounded-md border">
                            <ServiceDetailsProvider delayDuration={250}>
                            <Table scrollLabel={t.applicationList} className="[&_td]:px-3 [&_td]:py-3 [&_th]:px-3">
                                <TableHeader><TableRow>
                                    <TableHead>{t.applicationColumn}</TableHead>
                                    <TableHead>{t.status}</TableHead>
                                    <TableHead className="hidden md:table-cell">{t.serviceAccess}</TableHead>
                                    <TableHead className="text-right">{t.actions}</TableHead>
                                </TableRow></TableHeader>
                                <TableBody>{visibleRows.map(row => {
                                    const routes = routeCount(row);
                                    const appKey = appKeyFor(row);
                                    const hasActions = canEdit(row) || (canWrite && canRetryInstall(row));
                                    return <TableRow key={row.key} data-testid={`service-row-${row.key}`}>
                                        <TableCell>
                                            <div className="flex min-w-0 items-center gap-2.5">
                                                <EntityIcon name={row.name?.trim() || row.key} icon={row.menuIcon} size="md" />
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1">
                                                        <Button variant="ghost" id={`service-detail-trigger-${row.key}`} type="button" aria-haspopup="dialog" onClick={() => select(row)}
                                                            className="h-auto min-w-0 max-w-32 shrink justify-start rounded-sm p-0 text-left hover:bg-transparent hover:underline sm:max-w-52">
                                                            <span className="truncate" title={row.name}>{row.name}</span>
                                                        </Button>
                                                        <ServiceTrust service={row} t={t} compact />
                                                        {row.builtin && <ServiceBuiltIn t={t} />}
                                                    </div>
                                                    <code className="block max-w-32 truncate text-xs text-muted-foreground sm:max-w-52" title={appKey}>
                                                        {appKey}
                                                    </code>
                                                </div>
                                            </div>
                                        </TableCell>
                                        <TableCell className="whitespace-normal">{statusBadges(row, statusFor(row))}</TableCell>
                                        <TableCell className="hidden md:table-cell">
                                            {routes.length ? <Button variant="ghost" size="sm" className="max-w-full justify-start px-1.5" onClick={() => select(row)}>
                                                <Route aria-hidden="true" />
                                                <span className="max-w-40 truncate font-mono" title={routes[0]}>{routes[0]}</span>
                                                {routes.length > 1 && <Badge variant="secondary">+{routes.length - 1}</Badge>}
                                            </Button> : <span className="text-sm text-muted-foreground">{t.noEntrances}</span>}
                                        </TableCell>
                                        <TableCell className="text-right">
                                            {hasActions && <DropdownMenu modal={false}>
                                                <DropdownMenuTrigger asChild>
                                                    <Button type="button" variant="ghost" size="icon-sm" disabled={busy} aria-label={t.moreActions}><Ellipsis aria-hidden="true" /></Button>
                                                </DropdownMenuTrigger>
                                                <DropdownMenuContent align="end">
                                                    <DropdownMenuItem onSelect={() => select(row)}>{t.showDetails}</DropdownMenuItem>
                                                    {canEdit(row) && <DropdownMenuItem onSelect={() => editService(row)}>{t.edit}</DropdownMenuItem>}
                                                    {canWrite && !row.builtin && !canEditService(row) && row.entryType && row.entryType !== "none" &&
                                                        <DropdownMenuItem onSelect={() => {
                                                            const reference = row.menuTitleReference;
                                                            const direct = reference?.kind === "text" && reference.parts.every(part => typeof part === "string");
                                                            setMenuDraft({ row, text: direct ? reference!.parts.join("") : "", reference: direct ? null : reference });
                                                            setError("");
                                                        }}>{t.menuTitle}</DropdownMenuItem>}
                                                    {canEdit(row) && <DropdownMenuItem onSelect={() => toggleAvailability(row)}>
                                                        {row.enabled === false ? t.resumeIntegration : t.pauseIntegration}
                                                    </DropdownMenuItem>}
                                                    {canWrite && canRetryInstall(row) && <DropdownMenuItem onSelect={() => confirm(
                                                        t.retryInstallation, () => request(`services/${row.key}/install/retry`, "POST"),
                                                    )}>{t.retryInstallation}</DropdownMenuItem>}
                                                    {canWrite && canEditService(row) && row.gatewayRollbackAvailable && <DropdownMenuItem onSelect={() => confirm(
                                                        t.rollBackGatewayConfiguration, () => request(`services/${row.key}/gateway/rollback`, "POST", baseline(row)), row.key,
                                                    )}>{t.rollback}</DropdownMenuItem>}
                                                    {canWrite && canEditService(row) && <>
                                                        <DropdownMenuSeparator />
                                                        <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => confirm(
                                                            t.removeServiceRegistration, () => request(`services/${row.key}`, "DELETE", baseline(row)), row.key,
                                                        )}>{t.remove}</DropdownMenuItem>
                                                    </>}
                                                </DropdownMenuContent>
                                            </DropdownMenu>}
                                        </TableCell>
                                    </TableRow>;
                                })}</TableBody>
                            </Table>
                            </ServiceDetailsProvider>
                        </div>
                    )}
                </CardContent>
            </Card>
            <Sheet open={!!selected} onOpenChange={open => {
                if (!open && !busy) { setSelection(null); setEditingDeclaration(false); setError(""); }
            }}>
                {selected && <SheetContent className="w-full gap-0 sm:max-w-2xl"
                    onOpenAutoFocus={event => {
                        const title = detailTitleRef.current;
                        if (!title) return;
                        event.preventDefault();
                        title.focus({ preventScroll: true });
                    }}
                    onCloseAutoFocus={event => {
                        const last = document.getElementById(`service-detail-trigger-${selected.key}`) ??
                            (selectedTarget && document.getElementById(`service-detail-trigger-${selectedTarget.key}`)) ??
                            document.getElementById("service-list-search");
                        if (last) { event.preventDefault(); last.focus(); }
                    }}>
                    <SheetHeader className="border-b px-5 pr-12 sm:px-6">
                        <SheetTitle ref={detailTitleRef} tabIndex={-1} className="break-words text-lg focus:outline-none">{selected.name}</SheetTitle>
                        <SheetDescription className="break-all">{selected.key} · {selected.baseUrl}</SheetDescription>
                    </SheetHeader>
                    <ServiceDetailsProvider delayDuration={250}>
                    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 sm:p-6">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            {statusBadges(selected, selectedStatus)}
                            {canEdit(selected) && <div className="flex flex-wrap gap-2">
                                <Button variant="outline" size="sm" disabled={busy} onClick={() => editService(selected)}>{t.edit}</Button>
                                <Button variant="outline" size="sm" disabled={busy} onClick={() => toggleAvailability(selected)}>
                                    {selected.enabled === false ? t.resumeIntegration : t.pauseIntegration}
                                </Button>
                                {selected.enabled !== false && selectedDeclaration && pageRows.some(page => page.enabled) &&
                                    <Button variant="outline" size="sm" disabled={busy} onClick={() => togglePages(selectedDeclaration, false)}>
                                        {lifecycle.pausePages}
                                    </Button>}
                                {selected.enabled !== false && selectedDeclaration && pageRows.some(page => !page.enabled) &&
                                    <Button variant="outline" size="sm" disabled={busy} onClick={() => togglePages(selectedDeclaration, true)}>
                                        {lifecycle.resumePages}
                                    </Button>}
                                {selected.pageTargetServiceKey && selected.gatewayRollbackAvailable &&
                                    <Button variant="outline" size="sm" disabled={busy} onClick={() => confirm(
                                        t.rollBackGatewayConfiguration, () => request(`services/${selected.key}/gateway/rollback`, "POST", baseline(selected)), selected.key,
                                    )}>{t.rollback}</Button>}
                                {selected.pageTargetServiceKey && <Button variant="outline" size="sm" className="text-destructive" disabled={busy} onClick={() => confirm(
                                    t.removeServiceRegistration, () => request(`services/${selected.key}`, "DELETE", baseline(selected)), selected.key,
                                )}>{t.remove}</Button>}
                                {selected.enabled === false && selectedDeclaration && <Button variant="outline" size="sm" className="text-destructive"
                                    disabled={busy} onClick={() => removeDeclaration(selectedDeclaration)}>
                                    {messages.applicationDeclarationUi.remove}
                                </Button>}
                            </div>}
                        </div>
                        {canReadDeployments && selectedDeclaration?.deploymentAttempt && <Button variant="outline" size="sm" asChild>
                            <Link href={"/deployments?attempt=" + encodeURIComponent(selectedDeclaration.deploymentAttempt)}>{messages.deployUi.delivery.viewDeployment}</Link>
                        </Button>}
                        {error && !draft && !confirmation && !originDraft && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        {selectedDeclaration && editingDeclaration && <section className="space-y-2 rounded-lg border p-3 text-sm">
                            <h3 className="font-medium">{t.editService}</h3>
                            <p className="text-muted-foreground">{t.declarationEditHint}</p>
                            <p className="break-all"><span className="text-muted-foreground">{t.declarationOrigin}: </span><code>{selectedDeclaration.origin}</code></p>
                            {selectedDeclaration.deploymentAttempt !== null ? <p className="text-muted-foreground">{t.deploymentSourceHint}</p>
                                : <Button size="sm" variant="outline" disabled={busy} onClick={() => {
                                    setError(""); setOriginDraft({ origin: selectedDeclaration.origin, source: selectedDeclaration });
                                }}>{t.changeOrigin}</Button>}
                        </section>}
                        <section className="space-y-2 border-b pb-4">
                            <h3 className="text-sm font-medium">{t.serviceAccess}</h3>
                            {routesFor(selected).length ? <div className="flex flex-wrap gap-1">
                                {routesFor(selected).map(route => route !== selected && route.pageTargetServiceKey ? (
                                    <div key={route.key} className="flex w-full flex-wrap items-center gap-2" data-testid={`service-page-entry-${route.key}`}>
                                        <ServiceRouting service={route} t={t} />
                                        <Badge variant="outline">{route.enabled === false ? t.integrationDisabled : t.integrationEnabled}</Badge>
                                        <Button variant="ghost" size="sm" onClick={() => select(route)}>{t.showDetails}</Button>
                                    </div>
                                ) : <ServiceRouting key={route.key} service={route} t={t} />)}
                            </div> : <p className="text-sm text-muted-foreground">{t.noEntrances}</p>}
                            {selected.enabled === false && <p className="text-xs text-muted-foreground">{t.pauseIntegrationHint}</p>}
                        </section>
                        <ApplicationRuntime key={selected.key + ":" + selected.id} service={selected} declaration={selectedDeclaration}
                            snapshot={data} locale={locale} busy={busy} canRevokeMf={canRevokeMf}
                            onRevokeMf={() => confirm(lifecycle.revokeCredential,
                                () => request("mf/identities/revoke", "POST", { serviceId: selected.id }),
                                undefined, lifecycle.removePermissionsHint)} />
                        {selected.pageTargetServiceKey ? <section className="space-y-2 border-b pb-4">
                            <h3 className="text-sm font-medium">{zh ? "目标服务" : "Target service"}</h3>
                            {selectedTarget && !selectedTarget.pageTargetServiceKey && selectedTarget.declarationOwnerId == null
                                ? <div className="flex flex-wrap items-center gap-2">
                                    <Button variant="outline" size="sm" onClick={() => select(selectedTarget)}>{selectedTarget.name}</Button>
                                    {selectedTarget.enabled === false && <Badge variant="outline">{t.integrationDisabled}</Badge>}
                                </div>
                                : <p className="text-sm text-muted-foreground">{selected.pageTargetServiceKey} · {zh ? "目标无法关联" : "Target unavailable"}</p>}
                        </section> : <section className="space-y-2 border-b pb-4" data-testid={`service-status-${selected.key}`}>
                            <h3 className="text-sm font-medium">{t.runtime}</h3>
                            {selectedStatus ? <div className="space-y-2 text-sm">
                                <dl className="flex flex-wrap gap-x-6 gap-y-2">
                                    {[
                                        { label: t.latency, value: selectedStatus.latencyMs, unit: "ms" },
                                        { label: "RSS", value: metric(selectedStatus.metrics, "memory.rssMB"), unit: "MB" },
                                        { label: t.uptime, value: metric(selectedStatus.metrics, "uptime"), unit: "s" },
                                        { label: "Event loop p99", value: metric(selectedStatus.metrics, "eventLoop.p99"), unit: "ms" },
                                        { label: t.recentRequests, value: metric(selectedStatus.metrics, "requests.lastMinute.count"), unit: "" },
                                    ].filter(reading => reading.value != null).map(reading => <div key={reading.label}>
                                        <dt className="text-muted-foreground">{reading.label}</dt><dd>{reading.value} {reading.unit}</dd>
                                    </div>)}
                                </dl>
                                {selectedStatus.error && <p className="break-words text-destructive">{selectedStatus.error}</p>}
                                <p className="text-xs text-muted-foreground">{new Date(selectedStatus.checkedAt).toLocaleString(locale)}</p>
                            </div> : <p className="text-sm text-muted-foreground">{t.noProbe}</p>}
                            {selected.installStatus && installLabels.has(selected.installStatus) && <div className="space-y-1">
                                <Badge variant={selected.installStatus === "failed" ? "destructive" : "outline"}>{installLabels.get(selected.installStatus)}</Badge>
                                {selected.installError && <p className="text-xs break-words text-destructive">{selected.installError}</p>}
                            </div>}
                        </section>}
                        <section className="space-y-2 border-b pb-4">
                            <h3 className="text-sm font-medium">{t.trustAndGrants}</h3>
                            <ServiceTrust service={selected} t={t} />
                            {!!selected.grants?.length && <p className="break-words text-xs text-muted-foreground">{selected.grants.join(" · ")}</p>}
                        </section>
                        {selectedDeclaration && <ApplicationDeclarationDetails
                            key={`${selectedDeclaration.serviceId}:${selectedDeclaration.serviceRevision}:${selectedDeclaration.sourceRevision}:${selectedDeclaration.deploymentAttempt}:${selectedDeclaration.candidate?.integrationFingerprint}`}
                            row={selectedDeclaration} locale={locale} registry={data.mfRegistry} canWrite={canEdit(selected)}
                            canApproveEsmApp={canApproveEsmApp} editing={editingDeclaration} busy={busy}
                            onApply={(grants, esmAppEntries, pageEntries) => void run(async () => {
                                const candidate = selectedDeclaration.candidate;
                                if (!candidate) return;
                                const approval = {
                                    expectedServiceId: selectedDeclaration.serviceId, expectedRevision: selectedDeclaration.serviceRevision,
                                    expectedSourceRevision: selectedDeclaration.sourceRevision,
                                    expectedDeploymentAttempt: selectedDeclaration.deploymentAttempt,
                                    expectedFingerprint: candidate.integrationFingerprint, grants, esmAppEntries, pageEntries,
                                    ...(esmAppEntries?.length && { trustEsmAppCode: true }),
                                };
                                const path = `application-declarations/${selected.key}`;
                                const approve = async (expectedCommerceImpact?: string) => {
                                    await request(`${path}/approve`, "POST", { ...approval, expectedCommerceImpact });
                                    setEditingDeclaration(false);
                                };
                                if (selected.key === "order-service") {
                                    const impact = await request<{
                                        fingerprint: string; blockers: string[]; revisionChanges: boolean;
                                        adminPermissions: { added: string[]; removed: string[] };
                                        grants: { added: string[]; removed: string[] };
                                        identities: Array<{ origin: string; version: number; state: "active" | "stale" }>;
                                    }>(`${path}/commerce-impact`, "POST", approval);
                                    setConfirmation({
                                        title: zh ? "复核 Commerce 声明变更" : "Review Commerce declaration changes",
                                        description: impact.revisionChanges
                                            ? (zh ? "审批将更新当前服务修订。" : "Approval will update the current service revision.")
                                            : (zh ? "本次审批等价于当前运行配置。" : "This approval matches the current runtime configuration."),
                                        blocked: impact.blockers.length > 0,
                                        action: () => approve(impact.fingerprint),
                                        details: <div className="space-y-2 break-words text-sm">
                                            {[
                                                { title: zh ? "新增可见入口的权限" : "Permissions gaining Admin entry visibility", codes: impact.adminPermissions.added },
                                                { title: zh ? "移除入口可见性的权限" : "Permissions losing Admin entry visibility", codes: impact.adminPermissions.removed },
                                                { title: zh ? "新增服务授权" : "Service grants added", codes: impact.grants.added },
                                                { title: zh ? "移除服务授权" : "Service grants removed", codes: impact.grants.removed },
                                            ].filter(item => item.codes.length).map(item => <div key={item.title}>
                                                <p className="font-medium">{item.title}</p>
                                                <p>{item.codes.join(" · ")}</p>
                                            </div>)}
                                            {impact.identities.length > 0 && <div>
                                                <p className="font-medium">{zh ? "关联的站点身份" : "Related site identities"}</p>
                                                <ul>{impact.identities.map(site => <li key={site.origin}>
                                                    {site.origin} · v{site.version} · {site.state === "active"
                                                        ? (zh ? "有效" : "Active") : (zh ? "需复核" : "Needs review")}
                                                </li>)}</ul>
                                            </div>}
                                            {impact.blockers.length > 0 && <p role="alert" className="text-destructive">
                                                {impact.blockers.includes("PORTAL_MIGRATION_REQUIRES_EXPLICIT_APPROVAL")
                                                    ? (zh ? "请先按站点审批流程处理受影响的有效身份。" : "Review the affected active identities through site approval first.")
                                                    : (zh ? "无法完成影响检查，请重新预览。" : "Impact check is incomplete. Preview again.")}
                                            </p>}
                                        </div>,
                                    });
                                    return;
                                }
                                await approve();
                                await refresh();
                            })}
                            onRevokeEsmApp={() => void run(async () => {
                                await request(`application-declarations/${selected.key}/esmapp/revoke`, "POST", {
                                    expectedServiceId: selectedDeclaration.serviceId, expectedRevision: selectedDeclaration.serviceRevision,
                                });
                                setEditingDeclaration(false);
                                await refresh();
                            })}
                            onPublication={() => void run(async () => {
                                await request(`application-declarations/${selected.key}/publication`, "POST", {
                                    expectedServiceId: selectedDeclaration.serviceId, expectedRevision: selectedDeclaration.serviceRevision,
                                    publicEnabled: !selectedDeclaration.publicEnabled,
                                });
                                await refresh();
                            })}
                        />}
                        {canReadMf && selected.id != null && data.mfRegistry?.producers.some(producer => producer.owner === String(selected.id)) &&
                            <FederationManager key={selected.id} permissions={mfPermissions} locale={locale} ownerId={selected.id}
                                snapshot={data.mfRegistry} onChanged={mfRegistry => {
                                    generationRef.current++;
                                    setData(previous => ({ ...previous, mfRegistry: (previous.mfRegistry?.revision ?? 0) > mfRegistry.revision ? previous.mfRegistry : mfRegistry }));
                                }} />}
                    {selectedManifest && ((row) => (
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
                                {row.hasManifest && (row.manifestVersion != null || row.fingerprint) ? (
                                    <p>{[
                                        row.manifestVersion != null ? `v${row.manifestVersion}` : "",
                                        typeof row.fingerprint === "string" ? row.fingerprint.slice(0, 12) : "",
                                    ].filter(Boolean).join(" · ")}</p>
                                ) : null}
                                {!row.hasManifest && !row.error ? (
                                    <p className="leading-relaxed text-muted-foreground">{t.noDeclarationHint}</p>
                                ) : null}
                                {Boolean(row.error) && (
                                    <p className="text-destructive">
                                        {String(row.error)}
                                    </p>
                                )}
                                {row.fetchedAt || row.failedAt ? (
                                    <p className="text-xs text-muted-foreground">
                                        {eventTime(String(row.fetchedAt || row.failedAt), locale)}
                                    </p>
                                ) : null}
                                {Array.isArray(row.resources) && row.resources.length > 0 && (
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
                                        <Collapsible.Root>
                                            <DetailsTrigger show={t.showIgnoredFields} hide={t.hideIgnoredFields} />
                                            <DetailsPayload value={row.ignoredFields} />
                                        </Collapsible.Root>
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
                    ))(selectedManifest)}
                        <section className="space-y-2">
                            <h3 className="text-sm font-medium">{t.recentEvents}</h3>
                            {selectedEvents.length === 0 ? <p className="text-sm text-muted-foreground">{t.noEvents}</p> : selectedEvents.map(event =>
                                <Collapsible.Root key={event.id} className="min-w-0 rounded-lg border p-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="min-w-0 text-sm break-words">
                                            <p>{event.type}</p>
                                            <p className="text-xs text-muted-foreground">{eventTime(event.createdAt, locale)}</p>
                                        </div>
                                        {event.payload != null && <DetailsTrigger show={t.showDetails} hide={t.hideDetails} />}
                                    </div>
                                    {event.payload != null && <DetailsPayload value={event.payload} />}
                                </Collapsible.Root>)}
                        </section>
                    </div>
                    </ServiceDetailsProvider>
                </SheetContent>}
            </Sheet>
            <Dialog open={!!originDraft} onOpenChange={open => {
                if (!open && !busy) { setOriginDraft(null); setError(""); }
            }}>
                <DialogContent onCloseAutoFocus={event => {
                    if (selected || selection || draft) { event.preventDefault(); return; }
                    const trigger = document.getElementById("service-add");
                    if (trigger) { event.preventDefault(); trigger.focus(); }
                }}>
                    <DialogHeader>
                        <DialogTitle>{originDraft?.source ? t.changeOrigin : t.addApplication}</DialogTitle>
                        <DialogDescription>{originDraft?.source ? t.changeOriginHint : t.discoverByUrlHint}</DialogDescription>
                    </DialogHeader>
                    {originDraft && <form className="space-y-4" onSubmit={event => {
                        event.preventDefault();
                        const { origin, source } = originDraft;
                        void run(async () => {
                            const discovered = source
                                ? await request<ApplicationDeclaration>(`application-declarations/${source.key}/source`, "POST", {
                                    expectedServiceId: source.serviceId, expectedRevision: source.serviceRevision, origin: origin.trim(),
                                })
                                : await request<ApplicationDeclaration & { created: boolean }>("application-declarations", "POST", { origin: origin.trim() });
                            await refresh();
                            setSelection({ key: discovered.key, id: discovered.serviceId });
                            setEditingDeclaration(!!source);
                            setOriginDraft(null);
                            if ("created" in discovered && !discovered.created) setNotice("reopened");
                        });
                    }}>
                        <div className="space-y-2">
                            <Label htmlFor="declaration-origin">{t.declarationOrigin}</Label>
                            <Input id="declaration-origin" required type="url" placeholder="http://notes:8186"
                                value={originDraft.origin} disabled={busy}
                                onChange={event => setOriginDraft({ ...originDraft, origin: event.target.value })} />
                        </div>
                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        <DialogFooter>
                            {!originDraft.source && <Button variant="ghost" type="button" disabled={busy} onClick={() => {
                                const origin = originDraft.origin.trim(); setOriginDraft(null); open(undefined, origin);
                            }}>{t.registerService}</Button>}
                            <Button type="submit" disabled={busy}>{busy ? t.discoveringApplication : originDraft.source ? t.discoverChanges : t.discoverApplication}</Button>
                        </DialogFooter>
                    </form>}
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!draft}
                onOpenChange={(open) => !open && !busy && setDraft(null)}
            >
                <DialogContent className="max-h-[85vh] overflow-y-auto w-[min(92vw,42rem)]">
                    <DialogHeader>
                        <DialogTitle>{draft?.editing ? t.editService : t.serviceRegistration}</DialogTitle>
                        <DialogDescription>
                            {
                                t.manualRegistrationHint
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
                                    setDraft(null);
                                    await refresh();
                                });
                            }}
                        >
                            {textField("key", t.serviceKey)}
                            {textField("baseUrl", t.serviceApiRoot, "url")}
                            <div className="grid gap-4 sm:grid-cols-2">
                                {textField("name", t.serviceName)}
                                {textField("scope", t.gatewayScope)}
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
                                <div className="space-y-2">
                                    <Label htmlFor="service-menuTitle">{t.menuTitle}</Label>
                                    <PublicTextInput id="service-menuTitle" value={draft.data.menuTitle ?? ""}
                                        reference={draft.data.menuTitleReference} locale={locale} disabled={busy}
                                        onChange={(menuTitle, menuTitleReference) => setDraft({
                                            ...draft, data: { ...draft.data, menuTitle, menuTitleReference },
                                        })} />
                                </div>
                                <IconPicker
                                    label={t.serviceIcon}
                                    name={draft.data.name?.trim() || draft.data.key}
                                    value={draft.data.menuIcon}
                                    disabled={busy}
                                    onChange={icon => setDraft({ ...draft, data: { ...draft.data, menuIcon: icon ?? "" } })}
                                />
                            </div>
                            <div className="flex items-center gap-1"><Label>{t.entryType}</Label>
                                <ServiceFieldTip label={t.entryType}>{messages.serviceFieldTips.entryType}</ServiceFieldTip>
                            </div>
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
                                    <div className="space-y-1">
                                        <Label>{t.portalVisibility}</Label>
                                        <Select
                                            disabled={busy}
                                            value={draft.data.portalVisibility ?? "primary"}
                                            onValueChange={(value) =>
                                                setDraft({
                                                    ...draft,
                                                    data: {
                                                        ...draft.data,
                                                        portalVisibility: value === "mapped-only" ? "mapped-only" : "primary",
                                                    },
                                                })
                                            }
                                        >
                                            <SelectTrigger>
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                                <SelectItem value="primary">{t.portalVisibilityPrimary}</SelectItem>
                                                <SelectItem value="mapped-only">{t.portalVisibilityMappedOnly}</SelectItem>
                                            </SelectContent>
                                        </Select>
                                        <p className="text-xs text-muted-foreground">
                                            {t.portalVisibilityHint}
                                        </p>
                                    </div>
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
                                            ) ??
                                            (draft.data.portalVisibility !== "mapped-only"
                                                ? isPrimaryRendererAssetRootedPattern(pattern)
                                                : null);
                                        const overlaps = data.entries.filter(row =>
                                            row.key !== draft.data.key && row.pathPattern &&
                                            routePatternsOverlap(pattern, row.pathPattern));
                                        const mapped = draft.data.portalVisibility === "mapped-only";
                                        const shadowed = overlaps.filter(row => !mapped && row.portalVisibility !== "mapped-only");
                                        const logical = overlaps.filter(row => mapped || row.portalVisibility === "mapped-only");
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
                                                {logical.length > 0 && <p className="text-xs text-amber-600">
                                                    {t.logicalOverlap} {logical.map(row => row.pathPattern).join(", ")}
                                                </p>}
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
                                                                                .key &&
                                                                            row.portalVisibility !== "mapped-only" && row.enabled !== false,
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
                                                                ...(draft.data.portalVisibility === "mapped-only" || draft.data.enabled === false ? [] : [{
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
                                                                }]),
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
                                        {t.trustLevels["first-party"].label}
                                    </SelectItem>
                                    <SelectItem value="second-party">
                                        {t.trustLevels["second-party"].label}
                                    </SelectItem>
                                    <SelectItem value="third-party">
                                        {t.trustLevels["third-party"].label}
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
                                <div className="flex items-center gap-1"><Label htmlFor="service-targets">{t.gatewayTargets}</Label>
                                    <ServiceFieldTip label={t.gatewayTargets}>{messages.serviceFieldTips.gatewayTargets}</ServiceFieldTip></div>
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
            <Dialog open={!!menuDraft} onOpenChange={open => { if (!open && !busy) setMenuDraft(undefined); }}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t.menuTitle}</DialogTitle>
                        <DialogDescription>{zh ? "留空时使用应用声明的菜单名称。" : "Leave empty to use the application's menu title."}</DialogDescription>
                    </DialogHeader>
                    {menuDraft && <form className="space-y-4" onSubmit={event => {
                        event.preventDefault();
                        void run(async () => {
                            const reference = menuDraft.reference ?? (menuDraft.text.trim() ? { kind: "text", parts: [menuDraft.text] } : null);
                            await request(`services/${menuDraft.row.key}/menu-title`, "PUT", { ...baseline(menuDraft.row), reference });
                            setMenuDraft(undefined);
                            setNotice("saved");
                            await refresh();
                        });
                    }}>
                        <Label htmlFor="managed-menu-title">{t.menuTitle}</Label>
                        <PublicTextInput id="managed-menu-title" value={menuDraft.text} reference={menuDraft.reference}
                            locale={locale} disabled={busy} onChange={(text, reference) => setMenuDraft({ ...menuDraft, text, reference })} />
                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        <DialogFooter><Button disabled={busy}>{t.saveService}</Button></DialogFooter>
                    </form>}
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
                                confirmation?.description ?? t.thisChangesServiceRoutingOrAvailableCapabilitiesConfirmToContinue
                            }
                        </DialogDescription>
                    </DialogHeader>
                    {error && <p role="alert">{error}</p>}
                    {confirmation?.details}
                    {confirmation?.impactKey && (
                        <section aria-label={t.impactTitle} className="space-y-2 rounded-md border p-3 text-sm">
                            <h3 className="font-medium">{t.impactTitle}</h3>
                            <p className="text-xs text-muted-foreground">{t.impactHint}</p>
                            {impact?.state === "loading" && <p className="text-muted-foreground">{t.impactLoading}</p>}
                            {impact?.state === "unavailable" && <p role="alert" className="text-muted-foreground">{t.impactUnavailable}</p>}
                            {impact?.state === "ready" && (
                                <div className="space-y-2">
                                    {!impact.referencedBy.applications.length && !impact.referencedBy.gatewayReferences.length &&
                                        !impact.referencedBy.directoryReferences?.length && !impact.mounts?.length && (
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
                                    {confirmation.removing && !!impact.ownedEntries?.length && <div>
                                        <p className="text-xs font-medium text-muted-foreground">{lifecycle.removeRegistrations}</p>
                                        <p className="break-all">{impact.ownedEntries.join(" · ")}</p>
                                    </div>}
                                    {!!impact.referencedBy.directoryReferences?.length && <div>
                                        <p className="text-xs font-medium text-muted-foreground">{lifecycle.directoryReferences}</p>
                                        <ul>{impact.referencedBy.directoryReferences.map(ref =>
                                            <li key={ref.key}><code>{ref.key}</code> → <code>{ref.parentKey}</code></li>)}</ul>
                                    </div>}
                                    {!!impact.mounts?.length && <div>
                                        <p className="text-xs font-medium text-muted-foreground">{lifecycle.mappedDomains}</p>
                                        <ServiceMounts mounts={impact.mounts} t={lifecycle} />
                                    </div>}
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
                            disabled={busy || confirmation?.blocked}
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
