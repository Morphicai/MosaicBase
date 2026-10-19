"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogFooter,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import zh from "@/lib/messages/zh-CN.json";
import en from "@/lib/messages/en-US.json";
import type { MfApplication, MfModule, MfTarget } from "@/lib/federation";
import { ApplicationOperations } from "./application-operations";
import { useInterfaceText } from "./providers";

type Removal = { kind: "modules"; item: MfModule } | { kind: "applications"; item: MfApplication };
const removalId = (value: Removal) => value.kind === "modules" ? value.item.key : value.item.appId;
type BindingRow = { capability: string; module: string };
type Part = { shell: string; rows: BindingRow[] };
type AppDraft = Omit<MfApplication, "browser" | "node"> & { browser: Part; node: Part | null; editing: boolean };
const part = (value?: { shell: string; bindings: Record<string, string> }): Part => ({
    shell: value?.shell || "",
    rows: Object.entries(value?.bindings || {}).map(([capability, module]) => ({ capability, module })),
});
export function FederationManager({
    canWrite,
    locale,
    services,
}: {
    canWrite: boolean;
    locale: string;
    services: Array<{ key: string; name: string }>;
}) {
    const t = (locale === "zh-CN" ? zh : en).federationUi;
    const text = useInterfaceText();
    const [modules, setModules] = useState<MfModule[]>([]),
        [apps, setApps] = useState<MfApplication[]>([]);
    const [ready, setReady] = useState(false),
        [busy, setBusy] = useState(false),
        [error, setError] = useState(""),
        [notice, setNotice] = useState<"saved" | "deleted" | "">("");
    const [moduleDraft, setModule] = useState<(MfModule & { editing: boolean }) | null>(null),
        [appDraft, setApp] = useState<AppDraft | null>(null);
    const [removing, setRemoving] = useState<Removal | null>(null);
    const [operationsApp, setOperationsApp] = useState<string | null>(null);
    const [conflict, setConflict] = useState(false), [latest, setLatest] = useState<MfModule | MfApplication | null>(null);
    const returnTo = useRef<HTMLElement | null>(null);
    const identity = moduleDraft ? `modules/${moduleDraft.key}` : appDraft ? `applications/${appDraft.appId}` : removing ? `${removing.kind}/${removalId(removing)}` : "";
    useEffect(() => { setConflict(false); setLatest(null); setError(""); }, [identity]);
    const restoreFocus = (event: Event) => { event.preventDefault(); if (returnTo.current?.isConnected) returnTo.current.focus(); };
    const busyRef = useRef(false),
        generation = useRef(0);
    async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
        const response = await fetch("/api/federation/" + path, {
            method,
            signal: AbortSignal.timeout(15_000),
            ...(body === undefined
                ? {}
                : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
        });
        const value = await response.json();
        if (!response.ok) throw Object.assign(new Error(response.status === 409 ? t.conflict : value.message || value.error || t.failed), { status: response.status });
        return value;
    }
    async function refresh() {
        const current = ++generation.current;
        const [nextModules, nextApps] = await Promise.all([
            request<MfModule[]>("modules"),
            request<MfApplication[]>("applications"),
        ]);
        if (current !== generation.current) return;
        setModules(nextModules);
        setApps(nextApps);
        setReady(true);
    }
    useEffect(() => {
        void refresh().catch(() => setError(t.failed));
        return () => {
            generation.current++;
        };
    }, []);
    async function run(action: () => Promise<void>) {
        if (busyRef.current) return;
        busyRef.current = true;
        setBusy(true);
        setError("");
        setNotice("");
        try {
            await action();
        } catch (reason) {
            if ((reason as {status?: number})?.status === 409) setConflict(true);
            setError(reason instanceof Error && reason.name !== "TypeError" ? reason.message : t.failed);
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    }
    function editApp(value?: MfApplication) {
        returnTo.current = document.activeElement as HTMLElement;
        setError("");
        setApp(
            value
                ? { ...value, editing: true, browser: part(value.browser), node: value.node ? part(value.node) : null }
                : {
                      appId: "",
                      rowRevision: 0,
                      name: "",
                      enabled: true,
                      ownerServiceKey: null,
                      entryServiceKeys: [],
                      browser: part(),
                      node: null,
                      editing: false,
                  }
        );
    }
    function choices(target: MfTarget) {
        return modules.filter((module) => module.target === target);
    }
    function ModuleSelect({
        id,
        target,
        value,
        onChange,
    }: {
        id: string;
        target: MfTarget;
        value: string;
        onChange: (key: string) => void;
    }) {
        return (
            <Select value={value} onValueChange={onChange} disabled={busy}>
                <SelectTrigger id={id}>
                    <SelectValue placeholder={t.selectModule} />
                </SelectTrigger>
                <SelectContent>
                    {choices(target).map((module) => (
                        <SelectItem key={module.key} value={module.key}>
                            {module.name} · {module.key}
                            {module.enabled ? "" : ` (${t.disabled})`}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        );
    }
    function mappings(target: MfTarget) {
        const draft = appDraft!,
            value = draft[target];
        if (!value) return null;
        const change = (next: Part) => setApp({ ...draft, [target]: next });
        return (
            <fieldset disabled={busy} className="space-y-3 rounded-md border p-4">
                <legend className="px-1 text-sm font-medium">{target === "browser" ? t.browser : t.node}</legend>
                <div className="space-y-2">
                    <Label htmlFor={`${target}-shell`}>{target} Shell</Label>
                    <ModuleSelect
                        id={`${target}-shell`}
                        target={target}
                        value={value.shell}
                        onChange={(shell) => change({ ...value, shell })}
                    />
                </div>
                {value.rows.map((row, index) => (
                    <div key={index} className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_1fr_auto]">
                        <div className="space-y-2">
                            <Label htmlFor={`${target}-cap-${index}`}>
                                {t.capability} {index + 1}
                            </Label>
                            <Input
                                id={`${target}-cap-${index}`}
                                required
                                value={row.capability}
                                onChange={(event) =>
                                    change({
                                        ...value,
                                        rows: value.rows.map((r, i) =>
                                            i === index ? { ...r, capability: event.target.value } : r
                                        ),
                                    })
                                }
                            />
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor={`${target}-module-${index}`}>
                                {t.module} {index + 1}
                            </Label>
                            <ModuleSelect
                                id={`${target}-module-${index}`}
                                target={target}
                                value={row.module}
                                onChange={(module) =>
                                    change({
                                        ...value,
                                        rows: value.rows.map((r, i) => (i === index ? { ...r, module } : r)),
                                    })
                                }
                            />
                        </div>
                        <Button
                            type="button"
                            variant="outline"
                            className="self-end"
                            onClick={() => change({ ...value, rows: value.rows.filter((_, i) => i !== index) })}
                        >
                            {t.remove}
                        </Button>
                    </div>
                ))}
                <Button
                    type="button"
                    variant="outline"
                    onClick={() => change({ ...value, rows: [...value.rows, { capability: "", module: "" }] })}
                >
                    {target} · {t.addBinding}
                </Button>
            </fieldset>
        );
    }
    function adoptLatest() {
        if (!latest || !canWrite || busy) return;
        if (moduleDraft && "key" in latest) setModule({ ...latest, editing: true });
        else if (appDraft && "appId" in latest) setApp({ ...latest, editing: true, browser: part(latest.browser), node: latest.node ? part(latest.node) : null });
        else if (removing?.kind === "modules" && "key" in latest) setRemoving({kind:"modules", item:latest});
        else if (removing?.kind === "applications" && "appId" in latest) setRemoving({kind:"applications", item:latest});
        setLatest(null); setConflict(false); setError("");
    }
    const dialogError = <>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {conflict && !latest && <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => { setLatest(await request<MfModule | MfApplication>(identity)); })}>{t.reviewLatest}</Button>}
        {latest && <section className="min-w-0 space-y-3 rounded-md border p-3" aria-label={t.compareTitle}>
            <h3 className="text-sm font-medium">{t.compareTitle}</h3><p className="text-sm text-muted-foreground">{t.compareHint}</p>
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                <div className="min-w-0 space-y-2"><h4 className="text-sm font-medium">{t.yourInput}</h4><pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(moduleDraft ? (({editing, ...fields}) => fields)(moduleDraft) : appDraft ? (({editing, ...fields}) => fields)(appDraft) : removing?.item, null, 2)}</pre></div>
                <div className="min-w-0 space-y-2"><h4 className="text-sm font-medium">{t.serverInput}</h4><pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-all text-xs">{JSON.stringify(latest, null, 2)}</pre></div>
            </div>
            <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" disabled={busy} onClick={() => setLatest(null)}>{t.keepInput}</Button><Button type="button" disabled={busy || !canWrite} onClick={adoptLatest}>{t.adoptServer}</Button></div>
        </section>}
    </>;
    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <p className="max-w-3xl text-sm text-muted-foreground">{t.description}</p>
                <Button variant="outline" disabled={busy} onClick={() => void run(refresh)}>
                    {t.refresh}
                </Button>
            </div>
            {notice && (
                <p role="status" className="text-sm">
                    {notice === "saved" ? t.savedHint : t.deleted}
                </p>
            )}
            {!moduleDraft && !appDraft && !removing && dialogError}
            {!ready && !error && (
                <p role="status" className="text-sm text-muted-foreground">
                    {t.loading}
                </p>
            )}
            <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-3">
                    <CardTitle>{t.modules}</CardTitle>
                    {canWrite && (
                        <Button
                            disabled={busy}
                            onClick={() => {
                                setError("");
                                returnTo.current = document.activeElement as HTMLElement;
                                setModule({
                                    key: "",
                                    rowRevision: 0,
                                    name: "",
                                    target: "browser",
                                    entry: "",
                                    expose: "./sdk",
                                    enabled: true,
                                    editing: false,
                                });
                            }}
                        >
                            {t.newModule}
                        </Button>
                    )}
                </CardHeader>
                <CardContent>
                    <p className="mb-3 text-xs text-muted-foreground sm:hidden">{t.scrollTable}</p>
                    <div className="overflow-x-auto rounded-md border">
                        <Table className="min-w-[850px]">
                            <TableHeader>
                                <TableRow>
                                    <TableHead>{t.name}</TableHead>
                                    <TableHead>{t.target}</TableHead>
                                    <TableHead>{t.entry}</TableHead>
                                    <TableHead>{t.status}</TableHead>
                                    <TableHead className="text-right">{t.actions}</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {modules.map((module) => (
                                    <TableRow key={module.key} data-testid={`mf-${module.key}`}>
                                        <TableCell>
                                            <span className="font-medium">{module.name}</span>
                                            <p className="text-xs text-muted-foreground">
                                                {module.key} · {module.expose}
                                            </p>
                                        </TableCell>
                                        <TableCell>{module.target}</TableCell>
                                        <TableCell className="max-w-64 whitespace-normal break-all text-xs">
                                            {module.entry}
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant={module.enabled ? "secondary" : "outline"}>
                                                {module.enabled ? t.enabled : t.disabled}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-right">
                                            {canWrite && (
                                                <div className="flex justify-end gap-2">
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        disabled={busy}
                                                        onClick={() => {
                                                            setError("");
                                                            returnTo.current = document.activeElement as HTMLElement;
                                                            setModule({ ...module, editing: true });
                                                        }}
                                                    >
                                                        {t.edit}
                                                    </Button>
                                                    <Button
                                                        size="sm"
                                                        variant="outline"
                                                        disabled={busy}
                                                        onClick={() => {
                                                            setError("");
                                                            returnTo.current = document.activeElement as HTMLElement;
                                                            setRemoving({ kind: "modules", item: module });
                                                        }}
                                                    >
                                                        {t.delete}
                                                    </Button>
                                                </div>
                                            )}
                                        </TableCell>
                                    </TableRow>
                                ))}
                                {!modules.length && (
                                    <TableRow>
                                        <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                                            {t.noModules}
                                        </TableCell>
                                    </TableRow>
                                )}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>
            <Card>
                <CardHeader className="flex flex-row items-center justify-between gap-3">
                    <CardTitle>{t.applications}</CardTitle>
                    {canWrite && (
                        <Button disabled={busy} onClick={() => editApp()}>
                            {t.newApplication}
                        </Button>
                    )}
                </CardHeader>
                <CardContent>
                    <p className="mb-3 text-xs text-muted-foreground sm:hidden">{t.scrollTable}</p>
                    <div className="overflow-x-auto rounded-md border">
                        <Table className="min-w-[850px]">
                            <TableHeader>
                                <TableRow>
                                    <TableHead>{t.name}</TableHead>
                                    <TableHead>{t.owner}</TableHead>
                                    <TableHead>{t.bindings}</TableHead>
                                    <TableHead>{t.status}</TableHead>
                                    <TableHead className="text-right">{t.actions}</TableHead>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {apps.map((app) => (
                                    <TableRow key={app.appId} data-testid={`mf-app-${app.appId}`}>
                                        <TableCell>
                                            <span className="font-medium">{app.name}</span>
                                            <p className="text-xs text-muted-foreground">{app.appId}</p>
                                        </TableCell>
                                        <TableCell>{app.ownerServiceKey || "—"}</TableCell>
                                        <TableCell className="max-w-80 whitespace-normal break-words text-xs">
                                            {[app.browser, app.node].filter(Boolean).map((selection, index) => (
                                                <div key={index}>
                                                    {index === 0 ? "browser" : "node"}: Shell={selection!.shell};{" "}
                                                    {Object.entries(selection!.bindings)
                                                        .map(([capability, module]) => `${capability} → ${module}`)
                                                        .join(", ")}
                                                </div>
                                            ))}
                                        </TableCell>
                                        <TableCell>
                                            <Badge variant={app.enabled ? "secondary" : "outline"}>
                                                {app.enabled ? t.enabled : t.disabled}
                                            </Badge>
                                        </TableCell>
                                        <TableCell className="text-right">
                                            <div className="flex justify-end gap-2">
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={busy}
                                                    onClick={() => setOperationsApp(app.appId)}
                                                >
                                                    {t.operations}
                                                </Button>
                                                {canWrite && (
                                                    <><Button
                                                        size="sm"
                                                        variant="outline"
                                                        disabled={busy}
                                                        onClick={() => editApp(app)}
                                                    >
                                                        {t.edit}
                                                    </Button><Button size="sm" variant="outline" disabled={busy} onClick={() => { returnTo.current = document.activeElement as HTMLElement; setRemoving({kind:"applications",item:app}); }}>{t.delete}</Button></>
                                                )}
                                            </div>
                                        </TableCell>
                                    </TableRow>
                                ))}
                                {!apps.length && (
                                    <TableRow>
                                        <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                                            {t.noApplications}
                                        </TableCell>
                                    </TableRow>
                                )}
                            </TableBody>
                        </Table>
                    </div>
                </CardContent>
            </Card>
            <Dialog
                open={!!moduleDraft}
                onOpenChange={(open) => {
                    if (!open && !busyRef.current) setModule(null);
                }}
            >
                <DialogContent closeDisabled={busy} onCloseAutoFocus={restoreFocus} className={`max-h-[90vh] overflow-y-auto ${latest ? "w-[min(92vw,48rem)]" : ""}`}>
                    <DialogHeader>
                        <DialogTitle>{moduleDraft?.editing ? t.editModule : t.newModule}</DialogTitle>
                        <DialogDescription>{t.savedHint}</DialogDescription>
                    </DialogHeader>
                    {moduleDraft && (
                        <form
                            className="space-y-4"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void run(async () => {
                                    if (!canWrite || conflict) return;
                                    const { editing, rowRevision, ...fields } = moduleDraft;
                                    const input = { ...fields, ...(editing ? {expectedRevision: rowRevision} : {}) };
                                    await request(
                                        editing ? `modules/${input.key}` : "modules",
                                        editing ? "PUT" : "POST",
                                        input
                                    );
                                    await refresh();
                                    setModule(null);
                                    setNotice("saved");
                                });
                            }}
                        >
                            <fieldset hidden={!!latest} disabled={busy || !canWrite} className="space-y-4">
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <div className="space-y-2">
                                        <Label htmlFor="mf-key">Key</Label>
                                        <Input
                                            id="mf-key"
                                            required
                                            disabled={moduleDraft.editing}
                                            pattern="[a-z][a-z0-9-]{0,49}"
                                            value={moduleDraft.key}
                                            onChange={(e) => setModule({ ...moduleDraft, key: e.target.value })}
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="mf-name">{t.name}</Label>
                                        <Input
                                            id="mf-name"
                                            required
                                            maxLength={100}
                                            value={moduleDraft.name}
                                            onChange={(e) => setModule({ ...moduleDraft, name: e.target.value })}
                                        />
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="mf-target">{t.target}</Label>
                                    <Select
                                        value={moduleDraft.target}
                                        disabled={busy}
                                        onValueChange={(target) =>
                                            setModule({ ...moduleDraft, target: target as MfTarget })
                                        }
                                    >
                                        <SelectTrigger id="mf-target">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="browser">Browser</SelectItem>
                                            <SelectItem value="node">Node</SelectItem>
                                        </SelectContent>
                                    </Select>
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="mf-entry">{t.entry}</Label>
                                    <Input
                                        id="mf-entry"
                                        type="url"
                                        required
                                        value={moduleDraft.entry}
                                        onChange={(e) => setModule({ ...moduleDraft, entry: e.target.value })}
                                    />
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="mf-expose">{t.expose}</Label>
                                    <Input
                                        id="mf-expose"
                                        required
                                        value={moduleDraft.expose}
                                        onChange={(e) => setModule({ ...moduleDraft, expose: e.target.value })}
                                    />
                                </div>
                                <label className="flex items-center gap-2 text-sm">
                                    <Checkbox
                                        checked={moduleDraft.enabled}
                                        onCheckedChange={(value) =>
                                            setModule({ ...moduleDraft, enabled: value === true })
                                        }
                                    />
                                    {t.enabled}
                                </label>
                            </fieldset>
                            {dialogError}
                            <DialogFooter>
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => {
                                        setModule(null);
                                        setError("");
                                    }}
                                >
                                    {t.cancel}
                                </Button>
                                <Button disabled={busy || conflict || !canWrite}>{t.save}</Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!appDraft}
                onOpenChange={(open) => {
                    if (!open && !busyRef.current) setApp(null);
                }}
            >
                <DialogContent closeDisabled={busy} onCloseAutoFocus={restoreFocus} className="max-h-[90vh] w-[min(92vw,48rem)] overflow-y-auto">
                    <DialogHeader>
                        <DialogTitle>{appDraft?.editing ? t.editApplication : t.newApplication}</DialogTitle>
                        <DialogDescription>{t.savedHint}</DialogDescription>
                    </DialogHeader>
                    {appDraft && (
                        <form
                            className="space-y-4"
                            onSubmit={(event) => {
                                event.preventDefault();
                                void run(async () => {
                                    const serialize = (value: Part) => {
                                        if (
                                            !value.shell ||
                                            value.rows.some((row) => !row.module || !row.capability.trim()) ||
                                            new Set(value.rows.map((row) => row.capability.trim())).size !==
                                                value.rows.length
                                        )
                                            throw new Error(t.invalidBindings);
                                        return {
                                            shell: value.shell,
                                            bindings: Object.fromEntries(
                                                value.rows.map((row) => [row.capability.trim(), row.module])
                                            ),
                                        };
                                    };
                                    if (!canWrite || conflict) return;
                                    const { editing, rowRevision, ...draft } = appDraft;
                                    const input = {
                                        ...draft,
                                        expectedRevision: rowRevision,
                                        browser: serialize(draft.browser),
                                        node: draft.node ? serialize(draft.node) : null,
                                    };
                                    await request(`applications/${input.appId}`, "PUT", input);
                                    await refresh();
                                    setApp(null);
                                    setNotice("saved");
                                });
                            }}
                        >
                            <fieldset hidden={!!latest} disabled={busy || !canWrite} className="space-y-4">
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <div className="space-y-2">
                                        <Label htmlFor="mf-app-id">App ID</Label>
                                        <Input
                                            id="mf-app-id"
                                            required
                                            disabled={appDraft.editing}
                                            pattern="[a-z][a-z0-9-]{0,49}"
                                            value={appDraft.appId}
                                            onChange={(e) => setApp({ ...appDraft, appId: e.target.value })}
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <Label htmlFor="mf-app-name">{t.name}</Label>
                                        <Input
                                            id="mf-app-name"
                                            required
                                            value={appDraft.name}
                                            onChange={(e) => setApp({ ...appDraft, name: e.target.value })}
                                        />
                                    </div>
                                </div>
                                <div className="space-y-2">
                                    <Label htmlFor="mf-owner">{t.owner}</Label>
                                    <Select
                                        value={appDraft.ownerServiceKey || "none"}
                                        disabled={busy}
                                        onValueChange={(key) =>
                                            setApp({ ...appDraft, ownerServiceKey: key === "none" ? null : key,
                                                entryServiceKeys: [...new Set([...appDraft.entryServiceKeys.filter(value => value !== appDraft.ownerServiceKey), ...(key === "none" ? [] : [key])])] })
                                        }
                                    >
                                        <SelectTrigger id="mf-owner">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="none">{t.noOwner}</SelectItem>
                                            {services.map((service) => (
                                                <SelectItem key={service.key} value={service.key}>
                                                    {service.name} · {service.key}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                                <fieldset className="space-y-3 rounded-lg border p-4">
                                    <legend className="px-1 text-sm font-medium">{text("admin.applications.entries")}</legend>
                                    <p className="text-sm text-muted-foreground">{text("admin.applications.entrieshint")}</p>
                                    <div className="grid gap-3 sm:grid-cols-2">{services.map(service => <label key={service.key} className="flex items-start gap-2 text-sm">
                                        <Checkbox checked={service.key === appDraft.ownerServiceKey || appDraft.entryServiceKeys.includes(service.key)} disabled={busy || service.key === appDraft.ownerServiceKey}
                                            onCheckedChange={checked => setApp({ ...appDraft, entryServiceKeys: checked === true ? [...new Set([...appDraft.entryServiceKeys, service.key])] : appDraft.entryServiceKeys.filter(key => key !== service.key) })} />
                                        <span className="min-w-0 break-words">{service.name} <span className="text-muted-foreground">· {service.key}</span></span>
                                    </label>)}</div>
                                </fieldset>
                                {mappings("browser")}
                                <label className="flex items-center gap-2 text-sm">
                                    <Checkbox
                                        checked={!!appDraft.node}
                                        onCheckedChange={(value) =>
                                            setApp({ ...appDraft, node: value === true ? part() : null })
                                        }
                                    />
                                    {t.nodeEnabled}
                                </label>
                                {mappings("node")}
                                <label className="flex items-center gap-2 text-sm">
                                    <Checkbox
                                        checked={appDraft.enabled}
                                        onCheckedChange={(value) => setApp({ ...appDraft, enabled: value === true })}
                                    />
                                    {t.enabled}
                                </label>
                            </fieldset>
                            {dialogError}
                            <DialogFooter>
                                <Button
                                    type="button"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => {
                                        setApp(null);
                                        setError("");
                                    }}
                                >
                                    {t.cancel}
                                </Button>
                                <Button disabled={busy || conflict || !canWrite}>{t.save}</Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            {operationsApp && (
                <ApplicationOperations appId={operationsApp} locale={locale} onClose={() => setOperationsApp(null)} />
            )}
            <Dialog
                open={!!removing}
                onOpenChange={(open) => {
                    if (!open && !busyRef.current) setRemoving(null);
                }}
            >
                <DialogContent closeDisabled={busy} onCloseAutoFocus={restoreFocus} className={`max-h-[90vh] overflow-y-auto ${latest ? "w-[min(92vw,48rem)]" : ""}`}>
                    <DialogHeader>
                        <DialogTitle>
                            {t.delete} · {removing ? removalId(removing) : ""}
                        </DialogTitle>
                        <DialogDescription>{removing?.kind === "applications" ? t.deleteApplicationHint : t.deleteHint}</DialogDescription>
                    </DialogHeader>
                    {dialogError}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() => {
                                setRemoving(null);
                                setError("");
                            }}
                        >
                            {t.cancel}
                        </Button>
                        <Button
                            variant="destructive"
                            disabled={busy || conflict || !canWrite}
                            onClick={() =>
                                void run(async () => {
                                    if (!canWrite || conflict || !removing) return;
                                    await request(`${removing.kind}/${removalId(removing)}`, "DELETE", {expectedRevision: removing.item.rowRevision});
                                    await refresh();
                                    setRemoving(null);
                                    setNotice("deleted");
                                })
                            }
                        >
                            {t.delete}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
