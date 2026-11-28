"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { GitBranch, KeyRound, Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { WorkspacePageHeading, WorkspaceSectionHeading } from "@/components/workspace-presentation";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { copyText } from "@/lib/clipboard";
import zh from "@/lib/messages/zh-CN.json";
import en from "@/lib/messages/en-US.json";
import type { CodeSourceItem, DeployAppItem, DeploymentRow, DeployTargetItem } from "@/lib/deploy-management";
import { applicationDeploymentHref, applicationSource, configuredAddress, deploymentHistoryHref, isManualReleaseSource, repositoryLink, targetApplications } from "@/lib/delivery-workspace";
import { deployRequest, DeployRequestFailure } from "@/lib/deploy-workspace-client";

type Editor = "target" | "rotate" | "disable" | "remove-target" | "source" | "remove-source";
type Mode = "targets" | "sources";
const defaultForm = { name: "", driverKey: "coolify-api", url: "", token: "", project: "", server: "", cloud: false,
  kind: "git-url" as "git-url" | "git-deploykey" | "image", installed: false, teardown: false };
type DeployKey = { publicKey: string; privateKeyRef: string };
type Workspace = { targets: DeployTargetItem[]; codeSources: CodeSourceItem[]; apps: DeployAppItem[]; deployments: DeploymentRow[] };

export function DeployTargetsManager({ initial, canWrite, locale, mode = "targets", selectedId, addSource = false }: {
  initial: Workspace; canWrite: boolean; locale: string; mode?: Mode; selectedId?: string; addSource?: boolean;
}) {
  const t = (locale === "zh-CN" ? zh : en).deployUi;
  const d = t.delivery;
  const router = useRouter();
  const [editor, setEditor] = useState<Editor | null>(addSource && canWrite ? "source" : null);
  const [form, setForm] = useState(defaultForm);
  const [key, setKey] = useState<DeployKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const sourcesMode = mode === "sources";
  const path = sourcesMode ? "/deploy-sources" : "/deploy-targets";
  const selectedTarget = !sourcesMode && initial.targets.find(row => row.targetId === selectedId) || undefined;
  const registeredSources = initial.codeSources.filter(isManualReleaseSource);
  const selectedSource = sourcesMode && registeredSources.find(row => row.codeSourceId === selectedId) || undefined;
  const sourceApps = (src: CodeSourceItem) => initial.apps.filter(app => app.codeSourceId === src.codeSourceId);
  const associated = selectedTarget ? targetApplications(selectedTarget.targetId, initial.apps, initial.deployments) : [];
  const date = (value: string | null) => value ? new Date(value).toLocaleString(locale) : t.common.notChecked;
  const layoutValue = (target: DeployTargetItem, name: "projectUuid" | "serverUuid") =>
    typeof target.driverConfig?.[name] === "string" ? target.driverConfig[name] : d.none;
  const sourceKinds = { "git-url": d.publicGit, "git-deploykey": d.privateGit, "managed-git": d.privateGit, image: d.image, forge: d.forgeConnection,
    "github-app": t.codeSources.kindGithubApp, gitlab: t.codeSources.kindGitlab };
  const targetDetail = (id: string) => path + "?target=" + encodeURIComponent(id);
  const sourceDetail = (id: string) => path + "?source=" + encodeURIComponent(id);

  function open(value: Editor) {
    setForm(defaultForm); setKey(null); setError(""); setMessage(""); setEditor(value);
  }
  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(""); setMessage("");
    try { await work(); }
    catch (failure) {
      const code = failure instanceof DeployRequestFailure ? failure.code : "FAILED";
      setError((t.errors as Record<string, string>)[code] || (t.errors as Record<string, string>)[code.split(":")[0]] || t.errors.FAILED);
    } finally { setBusy(false); }
  }
  function success(pathAfter?: string) {
    setEditor(null);
    setMessage(t.confirm.done);
    if (pathAfter) router.push(pathAfter);
    router.refresh();
  }
  async function submit() {
    await run(async () => {
      if (editor === "target") {
        const row = await deployRequest<DeployTargetItem>("targets", "POST", {
          name: form.name, driverKey: form.driverKey, baseUrl: form.url, credentialToken: form.token,
          ...(form.driverKey === "coolify-api" ? { driverConfig: { projectUuid: form.project, serverUuid: form.server } } : {}),
          ...(form.cloud ? { cloudConfirmed: true } : {}),
        });
        success(targetDetail(row.targetId));
      } else if (editor === "source") {
        const row = await deployRequest<CodeSourceItem>("code-sources", "POST", {
          name: form.name, kind: form.kind, config: { releaseAddress: form.url.trim(),
            ...(form.kind === "git-deploykey" && key ? { deployKeyRef: key.privateKeyRef, deployKeyPublic: key.publicKey } : {}) },
        });
        success(sourceDetail(row.codeSourceId));
      } else if (editor === "remove-source" && selectedSource) {
        await deployRequest("code-sources/" + selectedSource.codeSourceId, "DELETE");
        success(path);
      } else if (selectedTarget) {
        const base = "targets/" + selectedTarget.targetId;
        if (editor === "rotate") await deployRequest(base + "/rotate-token", "POST", { credentialToken: form.token });
        else if (editor === "disable") await deployRequest(base + "/disable", "POST");
        else if (editor === "remove-target") await deployRequest(base + (form.teardown ? "?teardown=1" : ""), "DELETE");
        success(editor === "remove-target" ? path : undefined);
      }
    });
  }
  async function testConnection(target: DeployTargetItem) {
    await run(async () => {
      const result = await deployRequest<{ ok: boolean; reason?: string }>(`targets/${target.targetId}/probe`, "POST");
      const label = result.ok ? t.targets.probeOk : `${t.targets.probeFailed}${result.reason ? " · " + result.reason : ""}`;
      if (result.ok) setMessage(label); else setError(label);
      router.refresh();
    });
  }
  const add = canWrite ? <Button size="sm" onClick={() => open(sourcesMode ? "source" : "target")}>
    <Plus />{sourcesMode ? d.sourceNew : d.addTarget}
  </Button> : undefined;
  const editorTitle = editor === "target" ? d.addTarget : editor === "source" ? d.sourceNew :
    editor === "rotate" ? t.targets.rotateTokenTitle : editor === "disable" ? t.targets.disable :
    editor === "remove-target" ? t.targets.removeTitle : d.sourceRemove;
  const confirmation = editor === "disable" || editor === "remove-target" || editor === "remove-source";
  const editorHint = editor === "disable" ? d.targetDisableHint : editor === "remove-target" ? d.targetRemoveHint :
    editor === "remove-source" ? d.sourceRemoveHint : editor === "source" ? d.sourceDescription :
    t.targets.credentialHint;
  const formReady = confirmation || (editor === "rotate" ? Boolean(form.token.trim()) :
    /^[a-z0-9][a-z0-9-]{0,62}$/.test(form.name) && Boolean(form.url.trim()) &&
    (editor === "source" ? (form.kind !== "git-deploykey" || Boolean(key && form.installed)) :
      Boolean(form.token.trim()) && (editor !== "target" || form.driverKey !== "coolify-api" || Boolean(form.project.trim() && form.server.trim()))));
  const status = (target: DeployTargetItem) => <Badge variant={target.lastProbeOk ? "secondary" : "destructive"}>{target.lastProbeOk ? t.health.probeOk : t.health.probeBad}</Badge>;
  function affected() {
    return associated.length === 0 ? <p className="text-sm text-muted-foreground">{d.targetEmpty}</p> :
      <ul className="space-y-2">{associated.map(({ row, name }) => <li key={row.deploymentId} className="flex flex-wrap items-center gap-2 text-sm">
        <Link className="underline underline-offset-4" href={deploymentHistoryHref(row.appId, row.envName, row.targetId)}>
          {name ?? `${d.noAssociation} #${row.appId}`}
        </Link>
        <Badge variant="outline">{row.envName}</Badge>
        <span className="text-muted-foreground">{row.isStale ? t.deployments.staleLabel + " · " : ""}{row.attemptPhase === "legacy" ? t.states[row.state] : t.attempts[row.attemptPhase]}</span>
      </li>)}</ul>;
  }
  function addressCell(address: string, image = false) {
    const href = image ? null : repositoryLink(address);
    return href ? <a href={href} target="_blank" rel="noreferrer" className="break-all text-primary underline-offset-4 hover:underline">{address}</a> : <span className="break-all">{address}</span>;
  }
  return <div className="space-y-6">
    <WorkspacePageHeading title={sourcesMode ? d.sourceTitle : t.targets.title} description={sourcesMode ? d.sourceDescription : d.targetDescription} />
    {!canWrite && <Alert><AlertDescription>{t.readOnly}</AlertDescription></Alert>}
    {error && !editor && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
    {message && <Alert role="status"><AlertDescription>{message}</AlertDescription></Alert>}

    {selectedId && <Button variant="outline" size="sm" asChild><Link href={path}>{d.back}</Link></Button>}
    {selectedId && !selectedSource && !selectedTarget && <EmptyState icon={<Server />} title={d.noMatch} />}
    {!selectedId && sourcesMode && <Card>
      <WorkspaceSectionHeading title={d.sourceTitle} actions={add} />
      <CardContent>
        {registeredSources.length === 0 ? <EmptyState icon={<GitBranch />}
          title={d.sourceMissing} description={d.sourceEmpty} /> :
          <Table><TableHeader><TableRow><TableHead>{d.sourceName}</TableHead><TableHead>{t.codeSources.kind}</TableHead><TableHead>{d.address}</TableHead><TableHead>{d.usedBy}</TableHead></TableRow></TableHeader>
            <TableBody>{registeredSources.map(source => {
              const apps = sourceApps(source);
              const addresses = [...new Set(apps.map(app => applicationSource(app).address))];
              return <TableRow key={source.codeSourceId}>
                <TableCell><Link className="font-medium text-primary hover:underline" href={sourceDetail(source.codeSourceId)}>{source.name}</Link></TableCell>
                <TableCell>{sourceKinds[source.kind]}</TableCell>
                <TableCell className="max-w-72 whitespace-normal">{configuredAddress(source) ? addressCell(configuredAddress(source)!, source.kind === "image") :
                  typeof source.config.baseUrl === "string" ? source.config.baseUrl : addresses.length === 1 ? addressCell(addresses[0]) : d.legacySource}</TableCell>
                <TableCell>{apps.length}</TableCell>
              </TableRow>;
            })}</TableBody></Table>}
      </CardContent>
    </Card>}
    {selectedSource && <Card>
      <WorkspaceSectionHeading title={selectedSource.name} description={sourceKinds[selectedSource.kind]} actions={
        canWrite ? <Button variant="outline" size="sm" disabled={sourceApps(selectedSource).length > 0} onClick={() => open("remove-source")}><Trash2 />{d.sourceRemove}</Button> : undefined
      } />
      <CardContent className="space-y-4">
        {configuredAddress(selectedSource) && <p className="text-sm">{addressCell(configuredAddress(selectedSource)!, selectedSource.kind === "image")}</p>}
        {typeof selectedSource.config.deployKeyPublic === "string" && <div className="space-y-2">
          <Label htmlFor="registered-pubkey">{t.codeSources.publicKey}</Label><Textarea id="registered-pubkey" readOnly value={selectedSource.config.deployKeyPublic} rows={2} />
          <Button variant="outline" size="sm" onClick={() => void run(async () => { if (await copyText(String(selectedSource.config.deployKeyPublic))) setMessage(t.common.copied); })}>{t.common.copy}</Button>
        </div>}
        <div className="space-y-2"><p className="text-sm font-medium">{d.usedBy}</p>
          {sourceApps(selectedSource).length === 0 ? <p className="text-sm text-muted-foreground">{d.none}</p> :
            <ul className="space-y-2">{sourceApps(selectedSource).map(app => <li key={app.appId} className="text-sm">
              <Link className="text-primary hover:underline" href={applicationDeploymentHref(app.appId)}>{app.name}</Link>
              <span className="ml-2 text-muted-foreground">{applicationSource(app).address}</span>
            </li>)}</ul>}
        </div>
      </CardContent>
    </Card>}
    {!selectedId && !sourcesMode && <Card>
      <WorkspaceSectionHeading title={t.targets.listTitle} description={t.targets.summary} actions={<>
        <Button variant="outline" size="sm" onClick={() => router.refresh()}><RefreshCw />{t.common.refresh}</Button>{add}
      </>} />
      <CardContent>{initial.targets.length === 0 ? <EmptyState icon={<Server />} title={t.targets.noTargets} description={t.targets.emptyHint} /> :
        <Table><TableHeader><TableRow><TableHead>{t.targets.targetName}</TableHead><TableHead>{d.supplier}</TableHead><TableHead>{d.project}</TableHead><TableHead>{d.server}</TableHead>
          <TableHead>{t.targets.state}</TableHead><TableHead>{d.connection}</TableHead><TableHead>{t.targets.lastProbe}</TableHead></TableRow></TableHeader>
          <TableBody>{initial.targets.map(target => <TableRow key={target.targetId}>
            <TableCell><Link className="font-medium text-primary hover:underline" href={targetDetail(target.targetId)}>{target.name}</Link></TableCell>
            <TableCell>{target.driverKey === "coolify-api" ? "Coolify" : target.driverKey}</TableCell>
            <TableCell className="max-w-44 truncate" title={layoutValue(target, "projectUuid")}>{layoutValue(target, "projectUuid")}</TableCell>
            <TableCell className="max-w-44 truncate" title={layoutValue(target, "serverUuid")}>{layoutValue(target, "serverUuid")}</TableCell>
            <TableCell><Badge variant="outline">{target.state === "active" ? t.targets.stateActive : t.targets.stateDisabled}</Badge></TableCell>
            <TableCell>{status(target)}</TableCell><TableCell>{date(target.lastProbeAt)}</TableCell>
          </TableRow>)}</TableBody></Table>}
      </CardContent>
    </Card>}
    {selectedTarget && <Card>
      <WorkspaceSectionHeading title={selectedTarget.name} description={selectedTarget.baseUrl} actions={canWrite && <>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void testConnection(selectedTarget)}>{d.testingTarget}</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => open("rotate")}><KeyRound />{t.targets.rotateToken}</Button>
        {selectedTarget.state === "active" ? <Button variant="outline" size="sm" disabled={busy} onClick={() => open("disable")}>{t.targets.disable}</Button> :
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => { await deployRequest(`targets/${selectedTarget.targetId}/enable`, "POST"); success(); })}>{t.targets.enable}</Button>}
        <Button variant="outline" size="sm" disabled={busy} onClick={() => open("remove-target")}><Trash2 />{t.targets.remove}</Button>
      </>} />
      <CardContent className="space-y-5">
        <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {[[d.supplier, selectedTarget.driverKey], [d.project, layoutValue(selectedTarget, "projectUuid")], [d.server, layoutValue(selectedTarget, "serverUuid")],
            [t.targets.state, selectedTarget.state === "active" ? t.targets.stateActive : t.targets.stateDisabled], [d.connection, status(selectedTarget)], [t.targets.lastProbe, date(selectedTarget.lastProbeAt)]].map(([label, value], index) =>
              <div key={index} className="space-y-1 break-all"><dt className="text-muted-foreground">{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <div className="space-y-2 border-t pt-4"><p className="font-medium">{d.targetApps}</p>{affected()}</div>
      </CardContent>
    </Card>}

    <Dialog open={!!editor} onOpenChange={value => { if (!value && !busy) { setEditor(null); setError(""); } }}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader><DialogTitle>{editorTitle}</DialogTitle><DialogDescription>{editorHint}</DialogDescription></DialogHeader>
        {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
        <div className="space-y-4">
          {!confirmation && editor !== "rotate" && <div className="space-y-1"><Label htmlFor="delivery-name">{editor === "target" ? t.targets.targetName : d.sourceName}</Label>
            <Input id="delivery-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} disabled={busy || !!key} placeholder="my-app" />
          </div>}
          {editor === "source" && <div className="space-y-1"><Label htmlFor="release-kind">{t.codeSources.kind}</Label>
            <Select disabled={busy || !!key} value={form.kind} onValueChange={(kind: typeof form.kind) => setForm({ ...form, kind })}>
              <SelectTrigger id="release-kind"><SelectValue /></SelectTrigger><SelectContent>
                <SelectItem value="git-url">{d.publicGit}</SelectItem><SelectItem value="git-deploykey">{d.privateGit}</SelectItem><SelectItem value="image">{d.image}</SelectItem>
              </SelectContent>
            </Select></div>}
          {editor === "target" && <div className="space-y-1"><Label htmlFor="target-driver">{d.supplier}</Label>
            <Select value={form.driverKey} onValueChange={driverKey => setForm({ ...form, driverKey })} disabled={busy}>
              <SelectTrigger id="target-driver"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="coolify-api">Coolify</SelectItem>
                {process.env.NODE_ENV !== "production" && <SelectItem value="fake">{t.targets.driverFake}</SelectItem>}</SelectContent>
            </Select>
          </div>}
          {!confirmation && editor !== "rotate" && <div className="space-y-1"><Label htmlFor="delivery-url">{editor === "target" ? t.targets.baseUrl : d.address}</Label>
            <Input id="delivery-url" value={form.url} onChange={e => setForm({ ...form, url: e.target.value, installed: false })} disabled={busy}
              placeholder={editor !== "source" ? "https://host.example.com" : form.kind === "image" ? "ghcr.io/org/app:latest" : form.kind === "git-deploykey" ? "git@git.example.com:org/app.git" : "https://git.example.com/org/app.git"} />
          </div>}
          {(editor === "target" || editor === "rotate") && <div className="space-y-1"><Label htmlFor="delivery-token">{t.targets.credentialToken}</Label>
            <Input id="delivery-token" type="password" autoComplete="new-password" value={form.token} onChange={e => setForm({ ...form, token: e.target.value })} disabled={busy} />
          </div>}
          {editor === "target" && form.driverKey === "coolify-api" && <>
            <div className="grid gap-3 sm:grid-cols-2">{(["project", "server"] as const).map(field => <div key={field} className="space-y-1">
              <Label htmlFor={field}>{d[field]} UUID</Label><Input id={field} value={form[field]} onChange={e => setForm({ ...form, [field]: e.target.value })} disabled={busy} />
            </div>)}</div>
            <label className="flex items-start gap-2 text-sm"><Checkbox checked={form.cloud} onCheckedChange={checked => setForm({ ...form, cloud: checked === true })} />{t.targets.cloudConfirm}</label>
          </>}
          {editor === "source" && form.kind === "git-deploykey" && <div className="space-y-2">
            {key ? <>
              <Label htmlFor="source-public-key">{t.codeSources.publicKey}</Label>
              <Textarea id="source-public-key" value={key.publicKey} readOnly rows={2} />
              <Button variant="outline" size="sm" onClick={() => void run(async () => { if (await copyText(key.publicKey)) setMessage(t.common.copied); })}>{message === t.common.copied ? t.common.copied : t.common.copy}</Button>
              <label className="flex items-start gap-2 text-sm"><Checkbox checked={form.installed} onCheckedChange={checked => setForm({ ...form, installed: checked === true })} />{d.installKey}</label>
            </> : <Button variant="outline" disabled={busy || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(form.name) || !form.url.trim()} onClick={() => void run(async () => {
              const suffix = Array.from(crypto.getRandomValues(new Uint8Array(4)), value => value.toString(16).padStart(2, "0")).join("");
              setKey(await deployRequest<DeployKey>("code-sources/deploy-keys", "POST", { label: `${form.name.slice(0, 54)}-${suffix}` }));
            })}><KeyRound />{t.codeSources.issueDeployKey}</Button>}
          </div>}
          {(editor === "disable" || editor === "remove-target") && <div className="space-y-2 rounded-md border p-3"><p className="text-sm font-medium">{d.targetApps}</p>{affected()}</div>}
          {editor === "remove-target" && <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={form.teardown} onCheckedChange={checked => setForm({ ...form, teardown: checked === true })} />
            <span>{t.targets.teardownLabel}<span className="block text-muted-foreground">{d.targetTeardownHint}</span></span>
          </label>}
        </div>
        <DialogFooter><Button variant="outline" disabled={busy} onClick={() => setEditor(null)}>{t.common.cancel}</Button>
          <Button variant={confirmation ? "destructive" : "default"} disabled={busy || !formReady} onClick={() => void submit()}>{busy ? t.common.working : t.common.confirm}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>;
}
