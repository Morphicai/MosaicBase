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
    const [modules, setModules] = useState<MfModule[]>([]),
        [apps, setApps] = useState<MfApplication[]>([]);
    const [ready, setReady] = useState(false),
        [busy, setBusy] = useState(false),
        [error, setError] = useState(""),
        [notice, setNotice] = useState("");
    const [moduleDraft, setModule] = useState<(MfModule & { editing: boolean }) | null>(null),
        [appDraft, setApp] = useState<AppDraft | null>(null);
    const [removing, setRemoving] = useState<MfModule | null>(null);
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
        if (!response.ok) throw new Error(value.message || value.error || t.failed);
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
            setError(reason instanceof Error && reason.name !== "TypeError" ? reason.message : t.failed);
        } finally {
            busyRef.current = false;
            setBusy(false);
        }
    }
    function editApp(value?: MfApplication) {
        setError("");
        setApp(
            value
                ? { ...value, editing: true, browser: part(value.browser), node: value.node ? part(value.node) : null }
                : {
                      appId: "",
                      name: "",
                      enabled: true,
                      ownerServiceKey: null,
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
    const dialogError = (
        <>
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
        </>
    );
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
                    {notice}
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
                                setModule({
                                    key: "",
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
                                                            setRemoving(module);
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
                                            {canWrite && (
                                                <Button
                                                    size="sm"
                                                    variant="outline"
                                                    disabled={busy}
                                                    onClick={() => editApp(app)}
                                                >
                                                    {t.edit}
                                                </Button>
                                            )}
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
                <DialogContent>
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
                                    const { editing, ...input } = moduleDraft;
                                    await request(
                                        editing ? `modules/${input.key}` : "modules",
                                        editing ? "PUT" : "POST",
                                        input
                                    );
                                    await refresh();
                                    setModule(null);
                                    setNotice(t.savedHint);
                                });
                            }}
                        >
                            <fieldset disabled={busy} className="space-y-4">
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
                                <Button disabled={busy}>{t.save}</Button>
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
                <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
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
                                    const { editing, ...draft } = appDraft;
                                    const input = {
                                        ...draft,
                                        browser: serialize(draft.browser),
                                        node: draft.node ? serialize(draft.node) : null,
                                    };
                                    await request(`applications/${input.appId}`, "PUT", input);
                                    await refresh();
                                    setApp(null);
                                    setNotice(t.savedHint);
                                });
                            }}
                        >
                            <fieldset disabled={busy} className="space-y-4">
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
                                            setApp({ ...appDraft, ownerServiceKey: key === "none" ? null : key })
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
                                <Button disabled={busy}>{t.save}</Button>
                            </DialogFooter>
                        </form>
                    )}
                </DialogContent>
            </Dialog>
            <Dialog
                open={!!removing}
                onOpenChange={(open) => {
                    if (!open && !busyRef.current) setRemoving(null);
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {t.delete} · {removing?.key}
                        </DialogTitle>
                        <DialogDescription>{t.deleteHint}</DialogDescription>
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
                            disabled={busy}
                            onClick={() =>
                                void run(async () => {
                                    await request(`modules/${removing!.key}`, "DELETE");
                                    await refresh();
                                    setRemoving(null);
                                    setNotice(t.deleted);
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
