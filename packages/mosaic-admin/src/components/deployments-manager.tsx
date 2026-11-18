"use client";
import { useEffect, useRef, useState } from "react";
import { matches } from "@mosaic-base/permission";
import { Loader2, Plus, RefreshCw, Rocket, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import zh from "@/lib/messages/zh-CN.json";
import en from "@/lib/messages/en-US.json";
import type {
  CodeSourceItem,
  DeployAppItem,
  DeployTargetItem,
  DeployTriggerResult,
  DeploymentRow,
  IntegrationRow,
} from "@/lib/deploy-management";

type Failure = { code: string; status?: number; body?: Record<string, unknown> };
class RequestFailure extends Error {
  constructor(public detail: Failure) { super(detail.code); }
}
const CODE_RE = /^[A-Z][A-Z0-9_]{2,100}(:[A-Za-z0-9_.:-]{1,64})?$/;
async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch("/api/deploy/" + path, {
      method,
      cache: "no-store",
      signal: AbortSignal.timeout(130000),
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch { throw new RequestFailure({ code: "NETWORK_UNAVAILABLE" }); }
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    const raw = value?.failureCode || value?.message || "";
    throw new RequestFailure({
      code: typeof raw === "string" && CODE_RE.test(raw) ? raw : response.status === 403 ? "FORBIDDEN" : "FAILED",
      status: response.status,
      body: value && typeof value === "object" ? value : undefined,
    });
  }
  return value as T;
}

type DeployRequest = {
  appId: string;
  envName: string;
  targetId: string;
  confirmGrantsReduced?: boolean;
  confirmVolumesRemoved?: boolean;
};
type Editor =
  | { kind: "register" }
  | { kind: "manifest"; app: DeployAppItem }
  | { kind: "secret"; app: DeployAppItem }
  | { kind: "overrides"; app: DeployAppItem }
  | { kind: "deploy"; app: DeployAppItem }
  | { kind: "remove-app"; app: DeployAppItem }
  | { kind: "integration"; app: DeployAppItem }
  | { kind: "confirm-grants"; pending: DeployRequest; grants: string[] | null }
  | { kind: "confirm-volumes"; pending: DeployRequest; volumes: string[] | null }
  | null;
type Preview = { ok: boolean; conflicts: string[]; errors: { field: string; message: string }[] };

export function DeploymentsManager({
  initial, permissions, locale,
}: {
  initial: { apps: DeployAppItem[]; deployments: DeploymentRow[]; targets: DeployTargetItem[]; codeSources: CodeSourceItem[] };
  permissions: string[];
  locale: string;
}) {
  const t = (locale === "zh-CN" ? zh : en).deployUi;
  const [apps, setApps] = useState(initial.apps);
  const [deployments, setDeployments] = useState(initial.deployments);
  const [targets, setTargets] = useState(initial.targets);
  const [codeSources] = useState(initial.codeSources);
  const [editor, setEditor] = useState<Editor>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorItems, setErrorItems] = useState<{ field: string; message: string }[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [integration, setIntegration] = useState<IntegrationRow[] | null>(null);
  const [filterApp, setFilterApp] = useState("all");
  const errorRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState({
    codeSourceId: "", repoRef: "", serviceScope: "", manifestYaml: "", deployKeyRef: "", deployKeyPublic: "",
    manifestText: "", envName: "prod", key: "", value: "", overridesText: "", targetId: "",
  });

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  const hasPermission = (code: string) => permissions.some(held => matches(held, code));
  const canWrite = hasPermission("platform:deploy:write");
  const canApprove = hasPermission("platform:deploy:approve");
  const deploymentEnvironments = (app: DeployAppItem) => {
    const domains = app.manifest.domains;
    return domains && typeof domains === "object" && !Array.isArray(domains)
      ? Object.keys(domains).filter(env => hasPermission(`deploy:${env}:${app.name}`))
      : [];
  };
  const watching = deployments.some(row => row.isPending);
  useEffect(() => {
    if (!watching) return;
    let disposed = false;
    let fetching = false;
    const timer = setInterval(async () => {
      if (fetching) return;
      fetching = true;
      try {
        const rows = await request<DeploymentRow[]>("deployments");
        if (!disposed) setDeployments(rows);
      } catch { /* Keep the last visible results; manual refresh remains available. */ }
      finally { fetching = false; }
    }, 5_000);
    return () => { disposed = true; clearInterval(timer); };
  }, [watching]);
  const date = (value: string | null) =>
    value ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) + " UTC" : t.common.notChecked;
  const message = (code: string) => (t.errors as Record<string, string>)[code] || (t.errors as Record<string, string>)[code.split(":")[0]] || t.errors.FAILED;
  const stateLabel = (state: string) => (t.states as Record<string, string>)[state] || state;
  const appName = (appId: string) => apps.find((a) => a.appId === appId)?.name || appId;
  const targetName = (targetId: string) => targets.find((target) => target.targetId === targetId)?.name || targetId;
  const activeTargets = targets.filter((target) => target.state === "active");

  function open(kind: Editor) {
    const environments = kind?.kind === "deploy" ? deploymentEnvironments(kind.app) : ["prod"];
    setForm({ codeSourceId: "", repoRef: "", serviceScope: "", manifestYaml: "", deployKeyRef: "", deployKeyPublic: "", manifestText: "", envName: environments.includes("prod") ? "prod" : environments[0] ?? "", key: "", value: "", overridesText: "", targetId: activeTargets.find(target => target.lastProbeOk)?.targetId || "" });
    setError(null); setErrorItems(null); setNotice(null); setPreview(null); setIntegration(null);
    setEditor(kind);
  }

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null); setErrorItems(null);
    try { await work(); }
    catch (failure) {
      if (failure instanceof RequestFailure) {
        setError(message(failure.detail.code));
        const body = failure.detail.body as { errors?: { field: string; message: string }[] } | undefined;
        if (Array.isArray(body?.errors)) setErrorItems(body.errors);
      } else setError(t.errors.FAILED);
      setTimeout(() => errorRef.current?.focus(), 0);
    } finally { setBusy(false); }
  }

  async function reloadApps() { setApps(await request<DeployAppItem[]>("apps")); setTargets(await request<DeployTargetItem[]>("targets")); }
  async function reloadDeployments(appId?: string) {
    setDeployments(await request<DeploymentRow[]>("deployments" + (appId ? `?appId=${encodeURIComponent(appId)}` : "")));
  }

  async function runPreview(): Promise<Preview> {
    const result = await request<{ manifest: Record<string, unknown>; domainConflicts: string[] }>("apps/preview", "POST", { manifestYaml: form.manifestYaml });
    const next: Preview = { ok: result.domainConflicts.length === 0, conflicts: result.domainConflicts, errors: [] };
    setPreview(next);
    return next;
  }

  async function openIntegration(app: DeployAppItem) {
    open({ kind: "integration", app });
    await run(async () => { setIntegration(await request<IntegrationRow[]>(`apps/${app.appId}/integration`)); });
  }

  async function submit() {
    if (!editor) return;
    await run(async () => {
      if (editor.kind === "register") {
        const check = await runPreview();
        if (!check.ok) return;
        await request("apps", "POST", {
          codeSourceId: form.codeSourceId, repoRef: form.repoRef, manifestYaml: form.manifestYaml,
          ...(form.serviceScope ? { serviceScope: form.serviceScope } : {}),
          ...(form.deployKeyRef ? { deployKeyRef: form.deployKeyRef } : {}),
          ...(form.deployKeyPublic ? { deployKeyPublic: form.deployKeyPublic } : {}),
        });
        await reloadApps();
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "manifest") {
        await request(`apps/${editor.app.appId}/manifest`, "PUT", { manifestYaml: form.manifestText });
        await reloadApps();
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "secret") {
        await request(`apps/${editor.app.appId}/secret-env`, "POST", { envName: form.envName, key: form.key, value: form.value });
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "overrides") {
        const overrides: Record<string, string> = {};
        for (const line of form.overridesText.split("\n")) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          const index = trimmed.indexOf("=");
          if (index <= 0) continue;
          overrides[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim();
        }
        await request(`apps/${editor.app.appId}/env-overrides`, "POST", { env: form.envName, overrides });
        await reloadApps();
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "deploy") {
        await submitDeploy({ appId: editor.app.appId, envName: form.envName, targetId: form.targetId });
      } else if (editor.kind === "remove-app") {
        await request(`apps/${editor.app.appId}`, "DELETE");
        await reloadApps(); await reloadDeployments();
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "confirm-grants") {
        await submitDeploy({ ...editor.pending, confirmGrantsReduced: true });
      } else if (editor.kind === "confirm-volumes") {
        await submitDeploy({ ...editor.pending, confirmVolumesRemoved: true });
      }
    });
  }

  async function submitDeploy(payload: DeployRequest) {
    try {
      const result = await request<DeployTriggerResult>(`apps/${payload.appId}/deploy`, "POST", payload);
      setDeployments(previous => [result.deployment, ...previous.filter(row => row.deploymentId !== result.deployment.deploymentId)]);
      setEditor(null);
      setNotice(result.deployment.attemptPhase === "unknown" ? t.attempts.unconfirmed : t.deployments.deployed);
    } catch (failure) {
      if (failure instanceof RequestFailure && (failure.detail.code === "CONFIRM_GRANTS_REDUCTION" || failure.detail.code === "CONFIRM_VOLUMES_REMOVAL")) {
        const body = failure.detail.body as { grants?: string[]; volumes?: string[] } | undefined;
        if (failure.detail.code === "CONFIRM_GRANTS_REDUCTION")
          setEditor({ kind: "confirm-grants", pending: { ...payload, confirmGrantsReduced: true }, grants: Array.isArray(body?.grants) ? body!.grants! : null });
        else
          setEditor({ kind: "confirm-volumes", pending: { ...payload, confirmVolumesRemoved: true }, volumes: Array.isArray(body?.volumes) ? body!.volumes! : null });
        return;
      }
      throw failure;
    }
  }

  async function approve(row: IntegrationRow, approveIt: boolean) {
    if (!row.approvalDeploymentId) return;
    await run(async () => {
      await request(`apps/${row.appId}/integration/${approveIt ? "approve" : "reject"}`, "POST", { envName: row.envName, deploymentId: row.approvalDeploymentId });
      setIntegration(await request<IntegrationRow[]>(`apps/${row.appId}/integration`));
      setNotice(t.confirm.done);
    });
  }

  async function refreshRow(row: DeploymentRow) {
    await run(async () => {
      await request(`deployments/${row.deploymentId}/refresh`, "POST");
      await reloadDeployments();
    });
  }

  const visibleDeployments = filterApp === "all" ? deployments : deployments.filter((row) => row.appId === filterApp);

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.deployments.title}</h1>
        <p className="text-sm text-muted-foreground">{t.deployments.description}</p>
      </div>
      {!canWrite && !canApprove && !apps.some(app => deploymentEnvironments(app).length > 0) && <Alert><AlertDescription>{t.readOnly}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
      {error && (
        <Alert variant="destructive">
          <AlertDescription ref={errorRef} tabIndex={-1}>
            {error}
            {errorItems && (
              <ul className="mt-1 list-disc pl-5 text-xs">
                {errorItems.map((item, index) => <li key={index}>{item.field}: {item.message}</li>)}
              </ul>
            )}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div><CardTitle>{t.apps.title}</CardTitle><CardDescription>{t.apps.description}</CardDescription></div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => run(async () => { await reloadApps(); await reloadDeployments(); })}><RefreshCw className="size-4" />{t.common.refresh}</Button>
            {canWrite && <Button size="sm" onClick={() => open({ kind: "register" })}><Plus className="size-4" />{t.apps.register}</Button>}
          </div>
        </CardHeader>
        <CardContent>
          {apps.length === 0 ? <p className="text-sm text-muted-foreground">{t.apps.noApps}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.deployments.appName}</TableHead><TableHead>{t.apps.repoRef}</TableHead>
                  <TableHead>{t.apps.manifestDigest}</TableHead><TableHead>{t.apps.hasDeployKey}</TableHead>
                  <TableHead className="w-72">{t.common.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {apps.map((app) => (
                  <TableRow key={app.appId}>
                    <TableCell className="font-medium">
                      {app.name}
                      {app.serviceScope && <Badge variant="secondary" className="ml-1.5">{app.serviceScope}</Badge>}
                    </TableCell>
                    <TableCell className="max-w-48 truncate text-xs text-muted-foreground">{app.repoRef}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">{app.manifestDigest.slice(0, 12) || "—"}</TableCell>
                    <TableCell><Badge variant={app.hasDeployKey ? "default" : "secondary"}>{app.hasDeployKey ? t.apps.hasDeployKey : t.apps.noDeployKey}</Badge></TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {deploymentEnvironments(app).length > 0 && <Button variant="outline" size="sm" onClick={() => { open({ kind: "deploy", app }); }}><Rocket className="size-3.5" />{t.apps.deploy}</Button>}
                        {canWrite && <Button variant="outline" size="sm" onClick={() => open({ kind: "manifest", app })}>{t.apps.syncManifest}</Button>}
                        {canWrite && <Button variant="outline" size="sm" onClick={() => open({ kind: "secret", app })}>{t.apps.secretFill}</Button>}
                        {canWrite && <Button variant="outline" size="sm" onClick={() => open({ kind: "overrides", app })}>{t.apps.envOverrides}</Button>}
                        <Button variant="outline" size="sm" onClick={() => openIntegration(app)}>{t.apps.integration}</Button>
                        {canWrite && <Button variant="ghost" size="icon" className="size-8" aria-label={t.apps.remove} onClick={() => open({ kind: "remove-app", app })}><Trash2 className="size-3.5" /></Button>}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div><CardTitle>{t.deployments.title}</CardTitle><CardDescription>{t.attempts.description}</CardDescription></div>
          <div className="flex items-center gap-2">
            <Label htmlFor="filter-app" className="text-xs text-muted-foreground">{t.deployments.filterApp}</Label>
            <Select value={filterApp} onValueChange={setFilterApp}>
              <SelectTrigger id="filter-app" className="h-8 w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t.deployments.allApps}</SelectItem>
                {apps.map((app) => <SelectItem key={app.appId} value={app.appId}>{app.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {visibleDeployments.length === 0 ? <p className="text-sm text-muted-foreground">{t.deployments.noDeployments}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.deployments.appName}</TableHead><TableHead>{t.deployments.envName}</TableHead>
                  <TableHead>{t.deployments.target}</TableHead><TableHead>{t.targets.state}</TableHead>
                  <TableHead>{t.deployments.resolvedUrl}</TableHead><TableHead>{t.deployments.checkedAt}</TableHead>
                  <TableHead className="w-24">{t.common.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {visibleDeployments.map((row) => (
                  <TableRow key={row.deploymentId}>
                    <TableCell className="font-medium">{appName(row.appId)}
                      <p className="text-xs text-muted-foreground">#{row.deploymentId}{row.sourceRevision ? ` · ${row.sourceRevision.slice(0, 12)}` : ""}</p>
                    </TableCell>
                    <TableCell><Badge variant="secondary">{row.envName}</Badge></TableCell>
                    <TableCell className="text-xs text-muted-foreground">{targetName(row.targetId)}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-1">
                        {row.isStale ? (
                          <Badge variant="outline" className="border-amber-500 text-amber-600" title={t.deployments.staleHint}>
                            {t.deployments.staleLabel}: {row.attemptPhase === "legacy" ? stateLabel(row.state) : t.attempts[row.attemptPhase]}
                          </Badge>
                        ) : (
                          <Badge variant={row.state === "healthy" ? "default" : row.state === "failed" || row.state === "unhealthy" ? "destructive" : "secondary"}>
                            {row.attemptPhase === "legacy" ? stateLabel(row.state) : t.attempts[row.attemptPhase]}
                          </Badge>
                        )}
                        {row.isDeploying && row.attemptPhase === "legacy" && <Badge variant="secondary">{t.deployments.isDeploying}</Badge>}
                        {row.stateRaw && <span className="text-xs text-muted-foreground">{row.stateRaw}</span>}
                      </div>
                      {row.failureSummary && <details className="mt-2 text-xs">
                        <summary className="cursor-pointer">{t.deployments.failureTail}</summary>
                        <pre className="mt-1 max-h-32 max-w-80 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2">{row.failureSummary.tail.join("\n")}</pre>
                      </details>}
                    </TableCell>
                    <TableCell className="max-w-48 truncate text-xs">
                      {row.resolvedUrl
                        ? <a href={row.resolvedUrl} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">{row.resolvedUrl}</a>
                        : <span className="text-muted-foreground">{t.deployments.noUrl}</span>}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {row.isStale ? `${t.deployments.staleLabel} · ${date(row.checkedAt)}` : date(row.checkedAt)}
                    </TableCell>
                    <TableCell>
                      {row.supplierConsoleUrl && <a className="mr-2 text-xs underline" href={row.supplierConsoleUrl} target="_blank" rel="noreferrer">{t.attempts.supplier}</a>}
                      {canWrite && <Button variant="outline" size="sm" onClick={() => refreshRow(row)}>{t.deployments.refreshRow}</Button>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={editor !== null} onOpenChange={(v) => { if (!v) setEditor(null); }}>
        <DialogContent className={editor?.kind === "integration" ? "max-w-2xl" : undefined}>
          <DialogHeader>
            <DialogTitle>
              {editor?.kind === "register" ? t.apps.registerTitle :
               editor?.kind === "manifest" ? t.apps.syncManifestTitle :
               editor?.kind === "secret" ? t.apps.secretFillTitle :
               editor?.kind === "overrides" ? t.apps.envOverridesTitle :
               editor?.kind === "deploy" ? t.deployments.deployTitle :
               editor?.kind === "remove-app" ? t.apps.removeTitle :
               editor?.kind === "integration" ? t.integration.title :
               editor?.kind === "confirm-grants" ? t.confirm.grantsTitle : t.confirm.volumesTitle}
            </DialogTitle>
            <DialogDescription>
              {editor?.kind === "manifest" ? t.apps.syncManifestHint :
               editor?.kind === "secret" ? t.apps.secretFillHint :
               editor?.kind === "overrides" ? t.apps.envOverridesHint :
               editor?.kind === "deploy" ? t.deployments.deployHint :
               editor?.kind === "remove-app" ? t.apps.removeHint :
               editor?.kind === "integration" ? t.integration.description :
               editor?.kind === "confirm-grants" ? (editor.grants?.length ? t.confirm.grantsDescription : t.confirm.grantsGeneric) :
               editor?.kind === "confirm-volumes" ? (editor.volumes?.length ? t.confirm.volumesDescription : t.confirm.volumesGeneric) : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {error && (
              <Alert variant="destructive">
                <AlertDescription ref={errorRef} tabIndex={-1}>
                  {error}
                  {errorItems && (
                    <ul className="mt-1 list-disc pl-5 text-xs">
                      {errorItems.map((item, index) => <li key={index}>{item.field}: {item.message}</li>)}
                    </ul>
                  )}
                </AlertDescription>
              </Alert>
            )}
            {(editor?.kind === "confirm-grants" || editor?.kind === "confirm-volumes") && (
              <ul className="list-disc rounded-md border bg-muted/40 p-3 pl-8 text-sm">
                {(editor.kind === "confirm-grants" ? editor.grants : editor.volumes)?.map((item) => <li key={item}>{item}</li>)
                  || <li className="text-muted-foreground">—</li>}
              </ul>
            )}
            {editor?.kind === "register" && (<>
              <div className="space-y-1"><Label htmlFor="a-source">{t.apps.codeSource}</Label>
                <Select value={form.codeSourceId} onValueChange={(value) => setForm({ ...form, codeSourceId: value })}>
                  <SelectTrigger id="a-source"><SelectValue placeholder={t.apps.selectCodeSource} /></SelectTrigger>
                  <SelectContent>
                    {codeSources.map((source) => <SelectItem key={source.codeSourceId} value={source.codeSourceId}>{source.name}</SelectItem>)}
                  </SelectContent>
                </Select></div>
              <div className="space-y-1"><Label htmlFor="a-repo">{t.apps.repoRef}</Label>
                <Input id="a-repo" value={form.repoRef} onChange={(e) => setForm({ ...form, repoRef: e.target.value })} placeholder="https://git.example.com/org/repo.git" />
                <p className="text-xs text-muted-foreground">{t.apps.repoRefHint}</p></div>
              <div className="space-y-1"><Label htmlFor="a-scope">{t.apps.serviceScope}</Label>
                <Input id="a-scope" value={form.serviceScope} onChange={(e) => setForm({ ...form, serviceScope: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="a-manifest">{t.apps.manifestYaml}</Label>
                <Textarea id="a-manifest" rows={8} className="font-mono text-xs" value={form.manifestYaml} onChange={(e) => setForm({ ...form, manifestYaml: e.target.value })} />
                <p className="text-xs text-muted-foreground">{t.apps.manifestHint}</p></div>
              <div className="space-y-1"><Label htmlFor="a-keyref">{t.apps.deployKeyRef}</Label>
                <Input id="a-keyref" value={form.deployKeyRef} onChange={(e) => setForm({ ...form, deployKeyRef: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="a-keypub">{t.apps.deployKeyPublic}</Label>
                <Textarea id="a-keypub" rows={3} className="font-mono text-xs" value={form.deployKeyPublic} onChange={(e) => setForm({ ...form, deployKeyPublic: e.target.value })} /></div>
              {preview && (
                preview.ok
                  ? <Alert><AlertDescription>{t.apps.previewOk}</AlertDescription></Alert>
                  : <Alert variant="destructive"><AlertDescription>
                      {t.apps.previewConflicts}
                      <ul className="list-disc pl-5 text-xs">{preview.conflicts.map((item) => <li key={item}>{item}</li>)}</ul>
                    </AlertDescription></Alert>
              )}
            </>)}
            {editor?.kind === "manifest" && (
              <div className="space-y-1"><Label htmlFor="m-text">{t.apps.manifestYaml}</Label>
                <Textarea id="m-text" rows={12} className="font-mono text-xs" value={form.manifestText} onChange={(e) => setForm({ ...form, manifestText: e.target.value })} />
                <p className="text-xs text-muted-foreground">{t.apps.syncManifestHint}</p></div>
            )}
            {editor?.kind === "secret" && (<>
              <div className="space-y-1"><Label htmlFor="se-env">{t.deployments.envName}</Label>
                <Input id="se-env" value={form.envName} onChange={(e) => setForm({ ...form, envName: e.target.value })} placeholder="prod" /></div>
              <div className="space-y-1"><Label htmlFor="se-key">{t.common.key}</Label>
                <Input id="se-key" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} placeholder="DATABASE_URL" /></div>
              <div className="space-y-1"><Label htmlFor="se-value">{t.common.value}</Label>
                <Input id="se-value" type="password" autoComplete="off" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></div>
            </>)}
            {editor?.kind === "overrides" && (<>
              <div className="space-y-1"><Label htmlFor="o-env">{t.deployments.envName}</Label>
                <Input id="o-env" value={form.envName} onChange={(e) => setForm({ ...form, envName: e.target.value })} placeholder="prod" /></div>
              <div className="space-y-1"><Label htmlFor="o-text">{t.apps.envOverrides}</Label>
                <Textarea id="o-text" rows={6} className="font-mono text-xs" value={form.overridesText} onChange={(e) => setForm({ ...form, overridesText: e.target.value })} placeholder={"KEY=value\nOTHER=value"} /></div>
            </>)}
            {editor?.kind === "deploy" && (<>
              <div className="space-y-1"><Label htmlFor="d-env">{t.deployments.envName}</Label>
                <Select value={form.envName} onValueChange={envName => setForm({ ...form, envName })}>
                  <SelectTrigger id="d-env"><SelectValue /></SelectTrigger>
                  <SelectContent>{deploymentEnvironments(editor.app).map(env => <SelectItem key={env} value={env}>{env}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="space-y-1"><Label htmlFor="d-target">{t.deployments.target}</Label>
                <Select value={form.targetId} onValueChange={(value) => setForm({ ...form, targetId: value })}>
                  <SelectTrigger id="d-target"><SelectValue placeholder={t.deployments.selectTarget} /></SelectTrigger>
                  <SelectContent>
                    {activeTargets.map((target) => <SelectItem key={target.targetId} value={target.targetId} disabled={!target.lastProbeOk}>{target.name}</SelectItem>)}
                  </SelectContent>
                </Select></div>
            </>)}
            {editor?.kind === "integration" && (
              integration === null ? <p className="text-sm text-muted-foreground">{t.common.working}</p> :
              integration.length === 0 ? <p className="text-sm text-muted-foreground">{t.integration.noIntegration}</p> : (
                <div className="space-y-3">
                  {integration.map((row) => (
                    <div key={row.envName} className="space-y-2 rounded-md border p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary">{row.envName}</Badge>
                        <Badge variant={row.state === "approved" ? "default" : row.state === "rejected" ? "destructive" : "secondary"}>
                          {row.state === "approved" ? t.integration.stateApproved : row.state === "rejected" ? t.integration.stateRejected : t.integration.statePending}
                        </Badge>
                        {row.approvedAt && <span className="text-xs text-muted-foreground">{t.integration.approvedBy}: {row.approvedBy || "—"} · {date(row.approvedAt)}</span>}
                        {row.approvalDeploymentId && <span className="font-mono text-xs">#{row.approvalDeploymentId} · {row.deployedDigest?.slice(0, 12)}</span>}
                      </div>
                      {row.pendingReason && (
                        <p className="text-xs text-amber-600">
                          {row.pendingReason.grantsAdded?.length ? `${t.integration.pendingGrantsAdded}: ${row.pendingReason.grantsAdded.join(", ")}` : ""}
                          {row.pendingReason.grantsAdded?.length && row.pendingReason.domainsAdded?.length ? " · " : ""}
                          {row.pendingReason.domainsAdded?.length ? `${t.integration.pendingDomainsAdded}: ${row.pendingReason.domainsAdded.join(", ")}` : ""}
                          {row.pendingReason.grantReasonsChanged?.length ? ` · ${t.attempts.grantReasonsChanged}: ${row.pendingReason.grantReasonsChanged.join(", ")}` : ""}
                        </p>
                      )}
                      <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                        <p>{t.integration.grantsApproved}: {row.grantsApproved.join(", ") || "—"}</p>
                        <p>{t.integration.declaredGrants}: {row.declaredGrants.join(", ") || "—"}</p>
                        <p>{t.integration.effectiveGrants}: {row.effectiveGrants.join(", ") || "—"}</p>
                        <p>{t.integration.domainsApproved}: {Object.values(row.domainsApproved || {}).flat().join(", ") || "—"}</p>
                        <p>{t.integration.declaredDomains}: {Object.values(row.declaredDomains || {}).flat().join(", ") || "—"}</p>
                      </div>
                      {row.requestedGrants.length > 0 && <ul className="space-y-1 text-xs">{row.requestedGrants.map(grant => <li key={grant.code}><code>{grant.code}</code> · {grant.reason}</li>)}</ul>}
                      {canApprove && row.state === "pending" && row.approvalDeploymentId && (
                        <div className="flex gap-2">
                          <Button size="sm" disabled={busy} onClick={() => approve(row, true)}>{t.integration.approve}</Button>
                          <Button size="sm" disabled={busy} variant="outline" onClick={() => approve(row, false)}>{t.integration.reject}</Button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditor(null)}>{t.common.cancel}</Button>
            {editor?.kind === "register" && (
              <Button variant="outline" disabled={busy || !form.manifestYaml} onClick={() => run(async () => { await runPreview(); })}>{t.apps.preview}</Button>
            )}
            {editor?.kind !== "integration" && editor?.kind !== "confirm-grants" && editor?.kind !== "confirm-volumes" && (
              <Button disabled={busy ||
                (editor?.kind === "register" && (!form.codeSourceId || !form.repoRef || !form.manifestYaml)) ||
                (editor?.kind === "manifest" && !form.manifestText) ||
                (editor?.kind === "secret" && (!form.envName || !form.key || !form.value)) ||
                (editor?.kind === "overrides" && (!form.envName || !form.overridesText)) ||
                (editor?.kind === "deploy" && (!form.envName || !form.targetId))}
                onClick={submit}>
                {busy && <Loader2 className="size-4 animate-spin" />}
                {editor?.kind === "deploy" ? t.deployments.trigger : editor?.kind === "remove-app" ? t.apps.remove : t.common.confirm}
              </Button>
            )}
            {(editor?.kind === "confirm-grants" || editor?.kind === "confirm-volumes") && (
              <Button disabled={busy} onClick={submit}>
                {busy && <Loader2 className="size-4 animate-spin" />}{t.common.proceed}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
