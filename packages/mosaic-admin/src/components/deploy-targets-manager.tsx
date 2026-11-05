"use client";
import { useEffect, useRef, useState } from "react";
import { Loader2, Plus, RefreshCw, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { copyText } from "@/lib/clipboard";
import zh from "@/lib/messages/zh-CN.json";
import en from "@/lib/messages/en-US.json";
import type { CodeSourceItem, CodeSourceKind, DeployTargetItem } from "@/lib/deploy-management";

type Failure = { code: string; status?: number };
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
      signal: AbortSignal.timeout(30000),
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch { throw new RequestFailure({ code: "NETWORK_UNAVAILABLE" }); }
  const value = await response.json().catch(() => null);
  if (!response.ok) {
    const raw = value?.failureCode || value?.message || "";
    throw new RequestFailure({
      code: typeof raw === "string" && CODE_RE.test(raw) ? raw : response.status === 403 ? "FORBIDDEN" : "FAILED",
      status: response.status,
    });
  }
  return value as T;
}

type Editor =
  | { kind: "target" }
  | { kind: "rotate"; target: DeployTargetItem }
  | { kind: "remove-target"; target: DeployTargetItem }
  | { kind: "source" }
  | { kind: "remove-source"; source: CodeSourceItem }
  | { kind: "deploy-key" }
  | null;

type Workspace = {
  targets: DeployTargetItem[];
  codeSources: CodeSourceItem[];
};

const kindLabels = (t: { codeSources: Record<string, string> }) => ({
  "git-url": t.codeSources.kindGitUrl,
  "git-deploykey": t.codeSources.kindGitDeployKey,
  "github-app": t.codeSources.kindGithubApp,
  gitlab: t.codeSources.kindGitlab,
  forge: t.codeSources.kindForge,
} as Record<CodeSourceKind, string>);

export function DeployTargetsManager({ initial, canWrite, locale }: { initial: Workspace; canWrite: boolean; locale: string }) {
  const t = (locale === "zh-CN" ? zh : en).deployUi;
  const [targets, setTargets] = useState(initial.targets);
  const [codeSources, setCodeSources] = useState(initial.codeSources);
  const [editor, setEditor] = useState<Editor>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [probeResult, setProbeResult] = useState<{ name: string; ok: boolean; reason?: string } | null>(null);
  const [deployKey, setDeployKey] = useState<{ publicKey: string; privateKeyRef: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState({
    name: "", driverKey: "coolify-api", baseUrl: "", credentialToken: "", driverConfigText: "", cloudConfirmed: false,
    sourceName: "", sourceKind: "git-deploykey" as CodeSourceKind, sourceConfigText: "", sourceCredentialText: "",
    keyLabel: "", teardown: false,
  });

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  const date = (value: string | null) =>
    value ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) + " UTC" : t.common.notChecked;
  const message = (code: string) => (t.errors as Record<string, string>)[code] || (t.errors as Record<string, string>)[code.split(":")[0]] || t.errors.FAILED;

  function open(kind: Editor) {
    setForm({ name: "", driverKey: "coolify-api", baseUrl: "", credentialToken: "", driverConfigText: "", cloudConfirmed: false, sourceName: "", sourceKind: "git-deploykey", sourceConfigText: "", sourceCredentialText: "", keyLabel: "", teardown: false });
    setError(null); setNotice(null); setCopied(false);
    setEditor(kind);
  }

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null); setNotice(null);
    try { await work(); }
    catch (failure) {
      setError(failure instanceof RequestFailure ? message(failure.detail.code) : t.errors.FAILED);
      setTimeout(() => errorRef.current?.focus(), 0);
    } finally { setBusy(false); }
  }

  function parseJson(text: string): Record<string, unknown> | undefined {
    if (!text.trim()) return undefined;
    const value = JSON.parse(text);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid");
    return value as Record<string, unknown>;
  }

  async function submit() {
    if (!editor) return;
    await run(async () => {
      if (editor.kind === "target") {
        let driverConfig: Record<string, unknown> | undefined;
        try { driverConfig = parseJson(form.driverConfigText); } catch { setError(t.errors.FAILED); return; }
        await request("targets", "POST", {
          name: form.name, driverKey: form.driverKey, baseUrl: form.baseUrl, credentialToken: form.credentialToken,
          ...(driverConfig ? { driverConfig } : {}), ...(form.cloudConfirmed ? { cloudConfirmed: true } : {}),
        });
        setTargets(await request<DeployTargetItem[]>("targets"));
        setEditor(null); setNotice(t.targets.created);
      } else if (editor.kind === "rotate") {
        await request(`targets/${editor.target.targetId}/rotate-token`, "POST", { credentialToken: form.credentialToken });
        setTargets(await request<DeployTargetItem[]>("targets"));
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "remove-target") {
        await request(`targets/${editor.target.targetId}${form.teardown ? "?teardown=1" : ""}`, "DELETE");
        setTargets(await request<DeployTargetItem[]>("targets"));
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "source") {
        let config: Record<string, unknown> | undefined, credential: Record<string, unknown> | undefined;
        try { config = parseJson(form.sourceConfigText); credential = parseJson(form.sourceCredentialText); }
        catch { setError(t.errors.FAILED); return; }
        await request("code-sources", "POST", {
          name: form.sourceName, kind: form.sourceKind,
          ...(config ? { config } : {}), ...(credential ? { credential } : {}),
        });
        setCodeSources(await request<CodeSourceItem[]>("code-sources"));
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "remove-source") {
        await request(`code-sources/${editor.source.codeSourceId}`, "DELETE");
        setCodeSources(await request<CodeSourceItem[]>("code-sources"));
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "deploy-key") {
        const result = await request<{ publicKey: string; privateKeyRef: string }>("code-sources/deploy-keys", "POST", { label: form.keyLabel });
        setDeployKey(result); setCopied(false);
      }
    });
  }

  async function probe(target: DeployTargetItem) {
    await run(async () => {
      const result = await request<{ ok: boolean; reason?: string }>(`targets/${target.targetId}/probe`, "POST");
      setProbeResult({ name: target.name, ...result });
      setTargets(await request<DeployTargetItem[]>("targets"));
    });
  }

  async function toggleState(target: DeployTargetItem) {
    await run(async () => {
      await request(`targets/${target.targetId}/${target.state === "active" ? "disable" : "enable"}`, "POST");
      setTargets(await request<DeployTargetItem[]>("targets"));
      setNotice(t.confirm.done);
    });
  }

  const kinds = kindLabels(t);

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.targets.title}</h1>
        <p className="text-sm text-muted-foreground">{t.targets.description}</p>
      </div>
      {!canWrite && <Alert><AlertDescription>{t.readOnly}</AlertDescription></Alert>}
      {notice && <Alert><AlertDescription>{notice}</AlertDescription></Alert>}
      {probeResult && (
        <Alert variant={probeResult.ok ? "default" : "destructive"}>
          <AlertDescription>
            {probeResult.name}: {probeResult.ok ? t.targets.probeOk : t.targets.probeFailed}{probeResult.reason ? ` · ${probeResult.reason}` : ""}
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div><CardTitle>{t.targets.title}</CardTitle><CardDescription>{t.targets.credentialHint}</CardDescription></div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => run(async () => { setTargets(await request<DeployTargetItem[]>("targets")); setCodeSources(await request<CodeSourceItem[]>("code-sources")); })}>
              <RefreshCw className="size-4" />{t.common.refresh}
            </Button>
            {canWrite && <Button size="sm" onClick={() => open({ kind: "target" })}><Plus className="size-4" />{t.targets.newTarget}</Button>}
          </div>
        </CardHeader>
        <CardContent>
          {targets.length === 0 ? <p className="text-sm text-muted-foreground">{t.targets.noTargets}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.targets.targetName}</TableHead><TableHead>{t.targets.driverKey}</TableHead>
                  <TableHead>{t.targets.baseUrl}</TableHead><TableHead>{t.targets.state}</TableHead>
                  <TableHead>{t.targets.lastProbe}</TableHead><TableHead>{t.targets.credentialRef}</TableHead>
                  <TableHead className="w-56">{t.common.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {targets.map((target) => (
                  <TableRow key={target.targetId}>
                    <TableCell className="font-medium">
                      <span className="inline-flex items-center gap-1.5"><Server className="size-3.5 text-muted-foreground" />{target.name}</span>
                      {target.cloudLabeled && <Badge variant="secondary" className="ml-1.5">{t.targets.cloudLabeled}</Badge>}
                    </TableCell>
                    <TableCell className="font-mono text-xs">{target.driverKey}</TableCell>
                    <TableCell className="max-w-48 truncate text-xs text-muted-foreground">{target.baseUrl}</TableCell>
                    <TableCell><Badge variant={target.state === "active" ? "default" : "secondary"}>{target.state === "active" ? t.targets.stateActive : t.targets.stateDisabled}</Badge></TableCell>
                    <TableCell className="text-xs">
                      <span className="text-muted-foreground">{date(target.lastProbeAt)}</span>{" "}
                      <Badge variant={target.lastProbeOk ? "default" : "destructive"} className="ml-1">{target.lastProbeOk ? t.targets.probeOk : t.targets.probeFailed}</Badge>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">{target.credentialRef}</TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {canWrite && <Button variant="outline" size="sm" onClick={() => probe(target)}>{t.targets.probe}</Button>}
                        {canWrite && <Button variant="outline" size="sm" onClick={() => open({ kind: "rotate", target })}>{t.targets.rotateToken}</Button>}
                        {canWrite && <Button variant="outline" size="sm" onClick={() => toggleState(target)}>{target.state === "active" ? t.targets.disable : t.targets.enable}</Button>}
                        {canWrite && <Button variant="ghost" size="icon" className="size-8" aria-label={t.targets.remove} onClick={() => open({ kind: "remove-target", target })}><Trash2 className="size-3.5" /></Button>}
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
          <div><CardTitle>{t.codeSources.title}</CardTitle><CardDescription>{t.codeSources.description}</CardDescription></div>
          <div className="flex gap-2">
            {canWrite && <Button variant="outline" size="sm" onClick={() => open({ kind: "deploy-key" })}>{t.codeSources.issueDeployKey}</Button>}
            {canWrite && <Button size="sm" onClick={() => open({ kind: "source" })}><Plus className="size-4" />{t.codeSources.newSource}</Button>}
          </div>
        </CardHeader>
        <CardContent>
          {codeSources.length === 0 ? <p className="text-sm text-muted-foreground">{t.codeSources.noSources}</p> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.codeSources.sourceName}</TableHead><TableHead>{t.codeSources.kind}</TableHead>
                  <TableHead>{t.codeSources.config}</TableHead><TableHead>{t.codeSources.privateKeyRef}</TableHead>
                  <TableHead className="w-24">{t.common.actions}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {codeSources.map((source) => (
                  <TableRow key={source.codeSourceId}>
                    <TableCell className="font-medium">{source.name}</TableCell>
                    <TableCell><Badge variant="secondary">{kinds[source.kind] || source.kind}</Badge></TableCell>
                    <TableCell className="max-w-56 truncate font-mono text-xs text-muted-foreground">
                      {Object.keys(source.config || {}).length ? JSON.stringify(source.config) : "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">{source.credentialRef || "—"}</TableCell>
                    <TableCell>
                      {canWrite && <Button variant="ghost" size="icon" className="size-8" aria-label={t.codeSources.removeSource} onClick={() => open({ kind: "remove-source", source })}><Trash2 className="size-3.5" /></Button>}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={editor !== null} onOpenChange={(v) => { if (!v) { setEditor(null); setDeployKey(null); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editor?.kind === "target" ? t.targets.newTargetTitle : editor?.kind === "rotate" ? t.targets.rotateTokenTitle :
               editor?.kind === "remove-target" ? t.targets.removeTitle : editor?.kind === "source" ? t.codeSources.newSourceTitle :
               editor?.kind === "remove-source" ? t.codeSources.removeSourceTitle : t.codeSources.issueDeployKey}
            </DialogTitle>
            <DialogDescription>
              {editor?.kind === "rotate" ? t.targets.credentialHint : editor?.kind === "remove-target" ? t.targets.removeHint :
               editor?.kind === "remove-source" ? t.codeSources.removeSourceHint : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {error && <Alert variant="destructive"><AlertDescription ref={errorRef} tabIndex={-1}>{error}</AlertDescription></Alert>}
            {deployKey && (
              <div className="space-y-3">
                <Alert><AlertDescription>{t.codeSources.deployKeyHint}</AlertDescription></Alert>
                <div className="space-y-1">
                  <Label htmlFor="dk-public">{t.codeSources.publicKey}</Label>
                  <Textarea id="dk-public" readOnly rows={4} className="font-mono text-xs" value={deployKey.publicKey} onFocus={(e) => e.currentTarget.select()} />
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={async () => setCopied(await copyText(deployKey.publicKey))}>
                    {copied ? t.common.copied : t.common.copy}
                  </Button>
                  <p className="font-mono text-xs text-muted-foreground">{t.codeSources.privateKeyRef}: {deployKey.privateKeyRef}</p>
                </div>
              </div>
            )}
            {!deployKey && editor?.kind === "target" && (<>
              <div className="space-y-1"><Label htmlFor="t-name">{t.targets.targetName}</Label>
                <Input id="t-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="coolify-prod" />
                <p className="text-xs text-muted-foreground">{t.targets.targetNameHint}</p></div>
              <div className="space-y-1"><Label htmlFor="t-driver">{t.targets.driverKey}</Label>
                <Select value={form.driverKey} onValueChange={(value) => setForm({ ...form, driverKey: value })}>
                  <SelectTrigger id="t-driver"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="coolify-api">{t.targets.driverCoolify}</SelectItem>
                    <SelectItem value="fake">{t.targets.driverFake}</SelectItem>
                  </SelectContent>
                </Select></div>
              <div className="space-y-1"><Label htmlFor="t-url">{t.targets.baseUrl}</Label>
                <Input id="t-url" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} placeholder="https://coolify.example.com" /></div>
              <div className="space-y-1"><Label htmlFor="t-token">{t.targets.credentialToken}</Label>
                <Input id="t-token" type="password" autoComplete="off" value={form.credentialToken} onChange={(e) => setForm({ ...form, credentialToken: e.target.value })} />
                <p className="text-xs text-muted-foreground">{t.targets.credentialHint}</p></div>
              <div className="space-y-1"><Label htmlFor="t-config">{t.targets.driverConfig}</Label>
                <Textarea id="t-config" rows={3} className="font-mono text-xs" value={form.driverConfigText} onChange={(e) => setForm({ ...form, driverConfigText: e.target.value })} placeholder={'{"projectUuid": "…", "serverUuid": "…"}'} />
                <p className="text-xs text-muted-foreground">{t.targets.driverConfigHint}</p></div>
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={form.cloudConfirmed} onCheckedChange={(v) => setForm({ ...form, cloudConfirmed: v === true })} />
                {t.targets.cloudConfirm}
              </label>
            </>)}
            {!deployKey && editor?.kind === "rotate" && (
              <div className="space-y-1"><Label htmlFor="r-token">{t.targets.credentialToken}</Label>
                <Input id="r-token" type="password" autoComplete="off" value={form.credentialToken} onChange={(e) => setForm({ ...form, credentialToken: e.target.value })} /></div>
            )}
            {!deployKey && editor?.kind === "remove-target" && (
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={form.teardown} onCheckedChange={(v) => setForm({ ...form, teardown: v === true })} />
                <span>
                  {t.targets.teardownLabel}
                  <span className="block text-xs text-muted-foreground">{t.targets.teardownHint}</span>
                </span>
              </label>
            )}
            {!deployKey && editor?.kind === "source" && (<>
              <div className="space-y-1"><Label htmlFor="s-name">{t.codeSources.sourceName}</Label>
                <Input id="s-name" value={form.sourceName} onChange={(e) => setForm({ ...form, sourceName: e.target.value })} placeholder="product-repo" /></div>
              <div className="space-y-1"><Label htmlFor="s-kind">{t.codeSources.kind}</Label>
                <Select value={form.sourceKind} onValueChange={(value) => setForm({ ...form, sourceKind: value as CodeSourceKind })}>
                  <SelectTrigger id="s-kind"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {(["git-deploykey", "git-url", "github-app", "gitlab", "forge"] as CodeSourceKind[]).map((kind) => (
                      <SelectItem key={kind} value={kind}>{kinds[kind]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select></div>
              <div className="space-y-1"><Label htmlFor="s-config">{t.codeSources.config}</Label>
                <Textarea id="s-config" rows={3} className="font-mono text-xs" value={form.sourceConfigText} onChange={(e) => setForm({ ...form, sourceConfigText: e.target.value })} placeholder={'{"repo": "https://…"}'} />
                <p className="text-xs text-muted-foreground">{t.codeSources.configHint}</p></div>
              <div className="space-y-1"><Label htmlFor="s-cred">{t.codeSources.credential}</Label>
                <Textarea id="s-cred" rows={3} className="font-mono text-xs" autoComplete="off" value={form.sourceCredentialText} onChange={(e) => setForm({ ...form, sourceCredentialText: e.target.value })} placeholder={'{"token": "…"}'} />
                <p className="text-xs text-muted-foreground">{t.codeSources.credentialHint}</p></div>
            </>)}
            {!deployKey && editor?.kind === "deploy-key" && (
              <div className="space-y-1"><Label htmlFor="k-label">{t.codeSources.sourceName}</Label>
                <Input id="k-label" value={form.keyLabel} onChange={(e) => setForm({ ...form, keyLabel: e.target.value })} placeholder="product-repo-key" /></div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => { setEditor(null); setDeployKey(null); }}>{deployKey ? t.common.close : t.common.cancel}</Button>
            {!deployKey && (
              <Button disabled={busy ||
                (editor?.kind === "target" && (!form.name || !form.baseUrl || !form.credentialToken)) ||
                (editor?.kind === "rotate" && !form.credentialToken) ||
                (editor?.kind === "source" && !form.sourceName) ||
                (editor?.kind === "deploy-key" && !form.keyLabel)}
                onClick={submit}>
                {busy && <Loader2 className="size-4 animate-spin" />}
                {editor?.kind === "remove-target" || editor?.kind === "remove-source" ? t.targets.remove : t.common.confirm}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
