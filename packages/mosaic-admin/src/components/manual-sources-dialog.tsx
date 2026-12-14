"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { copyText } from "@/lib/clipboard";
import zh from "@/lib/messages/zh-CN.json";
import en from "@/lib/messages/en-US.json";
import type { CodeSourceItem, DeployAppItem } from "@/lib/deploy-management";
import { applicationDeploymentHref, applicationSource, configuredAddress, repositoryLink } from "@/lib/delivery-workspace";
import { deployRequest, DeployRequestFailure } from "@/lib/deploy-workspace-client";

type SourceKind = "git-url" | "git-deploykey" | "image";
type DeployKey = { publicKey: string; privateKeyRef: string };
type Editor = { kind: "new" } | { kind: "edit"; source: CodeSourceItem } | { kind: "remove"; source: CodeSourceItem } | null;
const emptyForm = { name: "", kind: "git-url" as SourceKind, url: "", installed: false };

/**
 * 手动发布来源(公开 Git、手工 Deploy Key、镜像)的唯一管理入口:从注册流程和应用详情打开。
 * 托管仓库来源不在此管理;仍被应用引用的来源可编辑不可移除。
 */
export function ManualSourcesDialog({ open, onOpenChange, sources, apps, canWrite, locale, focus, startCreate = false, onChanged }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sources: CodeSourceItem[];
  apps: DeployAppItem[];
  canWrite: boolean;
  locale: string;
  focus?: string;
  startCreate?: boolean;
  onChanged: () => Promise<void>;
}) {
  const t = (locale === "zh-CN" ? zh : en).deployUi;
  const d = t.delivery;
  const [editor, setEditor] = useState<Editor>(null);
  const [form, setForm] = useState(emptyForm);
  const [key, setKey] = useState<DeployKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!open) return;
    setError(""); setMessage(""); setKey(null);
    setForm(emptyForm);
    if (startCreate && canWrite) setEditor({ kind: "new" });
    else setEditor(null);
  }, [open, startCreate, canWrite]);
  const registered = sources.filter(source => source.kind !== "managed-git" && source.kind !== "forge" && source.kind !== "github-app" && source.kind !== "gitlab");
  const focused = focus ? registered.find(source => source.codeSourceId === focus) : undefined;
  const sourceApps = (source: CodeSourceItem) => apps.filter(app => app.codeSourceId === source.codeSourceId);
  const kinds: Record<string, string> = { "git-url": d.publicGit, "git-deploykey": d.privateGit, image: d.image };
  const editing = editor?.kind === "edit" ? editor.source : undefined;
  const creating = editor?.kind === "new";
  function address(value: string | undefined, image = false) {
    const href = image ? null : repositoryLink(value ?? "");
    return value ? (href ? <a href={href} target="_blank" rel="noreferrer" className="break-all text-primary underline-offset-4 hover:underline">{value}</a>
      : <span className="break-all">{value}</span>) : <span className="text-muted-foreground">{d.legacySource}</span>;
  }
  function detail(source: CodeSourceItem) {
    const used = sourceApps(source);
    return <div className="space-y-3 rounded-md border p-3 text-sm">
      <p className="font-medium">{source.name} <span className="ml-2 text-muted-foreground">{kinds[source.kind]}</span></p>
      <p>{address(configuredAddress(source) ?? undefined, source.kind === "image")}</p>
      {typeof source.config.deployKeyPublic === "string" && <div className="space-y-2">
        <Label htmlFor="registered-pubkey">{t.codeSources.publicKey}</Label>
        <Textarea id="registered-pubkey" readOnly value={source.config.deployKeyPublic} rows={2} />
        <Button variant="outline" size="sm" onClick={() => void run(async () => { if (await copyText(String(source.config.deployKeyPublic))) setMessage(t.common.copied); })}>{t.common.copy}</Button>
      </div>}
      <div><p className="font-medium">{d.usedBy}</p>
        {used.length === 0 ? <p className="text-muted-foreground">{d.none}</p>
          : <ul className="mt-1 space-y-1">{used.map(app => <li key={app.appId}>
            <Link className="text-primary hover:underline" href={applicationDeploymentHref(app.appId)}>{app.displayName}</Link>
            <span className="ml-2 text-muted-foreground">{applicationSource(app).address}</span></li>)}</ul>}
      </div>
    </div>;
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
  function begin(value: Editor) {
    setForm(emptyForm); setKey(null); setError(""); setMessage(""); setEditor(value);
    if (value?.kind === "edit") setForm({ name: value.source.name, kind: value.source.kind as SourceKind,
      url: configuredAddress(value.source) ?? "", installed: true });
  }
  async function submit() {
    await run(async () => {
      if (editor?.kind === "remove") {
        await deployRequest("code-sources/" + editor.source.codeSourceId, "DELETE");
        await onChanged();
        setEditor(null); setMessage(t.confirm.done);
      } else if (editor?.kind === "edit") {
        await deployRequest("code-sources/" + editor.source.codeSourceId, "PATCH", { name: form.name, address: form.url.trim() });
        await onChanged();
        setEditor(null); setMessage(t.confirm.done);
      } else if (editor?.kind === "new") {
        const row = await deployRequest<CodeSourceItem>("code-sources", "POST", {
          name: form.name, kind: form.kind, config: { releaseAddress: form.url.trim(),
            ...(form.kind === "git-deploykey" && key ? { deployKeyRef: key.privateKeyRef, deployKeyPublic: key.publicKey } : {}) },
        });
        await onChanged();
        setEditor(null); setMessage(t.confirm.done + " · " + row.name);
      }
    });
  }
  const formReady = editor?.kind === "remove" || /^[a-z0-9][a-z0-9-]{0,62}$/.test(form.name) && Boolean(form.url.trim())
    && (!!editing || form.kind !== "git-deploykey" || Boolean(key && form.installed));
  const title = editor?.kind === "new" ? d.sourceNew : editor?.kind === "edit" ? d.editSource : editor?.kind === "remove" ? d.sourceRemove : d.manageSources;
  const description = editor?.kind === "new" ? d.sourceDescription : editor?.kind === "edit" ? d.editSourceHint
    : editor?.kind === "remove" ? d.sourceRemoveHint : d.sourcesHint;
  return <Dialog open={open} onOpenChange={value => { if (!value && !busy) { setEditor(null); onOpenChange(false); } }}>
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
      <DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription>{description}</DialogDescription></DialogHeader>
      {error && <Alert variant="destructive" role="alert"><AlertDescription>{error}</AlertDescription></Alert>}
      {message && <Alert role="status"><AlertDescription>{message}</AlertDescription></Alert>}
      {editor === null && <div className="space-y-3">
        <div className="flex flex-wrap justify-end gap-2">
          {canWrite && <Button size="sm" onClick={() => begin({ kind: "new" })}><Plus />{d.sourceNew}</Button>}
        </div>
        {registered.length === 0 ? <p className="text-sm text-muted-foreground">{d.sourceEmpty}</p> :
          <Table><TableHeader><TableRow><TableHead>{d.sourceName}</TableHead><TableHead>{t.codeSources.kind}</TableHead>
            <TableHead>{d.address}</TableHead><TableHead>{d.usedBy}</TableHead>{canWrite && <TableHead className="w-40">{t.common.actions}</TableHead>}</TableRow></TableHeader>
            <TableBody>{registered.map(source => {
              const used = sourceApps(source).length;
              return <TableRow key={source.codeSourceId} className={focused?.codeSourceId === source.codeSourceId ? "bg-muted/40" : undefined}>
                <TableCell className="font-medium">{source.name}</TableCell>
                <TableCell>{kinds[source.kind]}</TableCell>
                <TableCell className="max-w-72 whitespace-normal">{address(configuredAddress(source) ?? undefined, source.kind === "image")}</TableCell>
                <TableCell>{used}</TableCell>
                {canWrite && <TableCell><div className="flex gap-1">
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => begin({ kind: "edit", source })}>{d.editSource}</Button>
                  <Button variant="ghost" size="icon" aria-label={d.sourceRemove} title={used ? d.sourceInUse : d.sourceRemove}
                    disabled={busy || used > 0} onClick={() => begin({ kind: "remove", source })}><Trash2 /></Button>
                </div></TableCell>}
              </TableRow>;
            })}</TableBody></Table>}
        {focused && detail(focused)}
      </div>}
      {editor?.kind === "remove" && detail(editor.source)}
      {(creating || editing) && <div className="space-y-4">
        <div className="space-y-1"><Label htmlFor="source-name">{d.sourceName}</Label>
          <Input id="source-name" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} disabled={busy || !!key} placeholder="my-app" />
        </div>
        {creating && <div className="space-y-1"><Label htmlFor="release-kind">{t.codeSources.kind}</Label>
          <Select disabled={busy || !!key} value={form.kind} onValueChange={(kind: SourceKind) => setForm({ ...form, kind })}>
            <SelectTrigger id="release-kind"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="git-url">{d.publicGit}</SelectItem>
              <SelectItem value="git-deploykey">{d.privateGit}</SelectItem>
              <SelectItem value="image">{d.image}</SelectItem>
            </SelectContent>
          </Select>
        </div>}
        <div className="space-y-1"><Label htmlFor="source-address">{d.address}</Label>
          <Input id="source-address" value={form.url} onChange={e => setForm({ ...form, url: e.target.value, installed: false })} disabled={busy}
            placeholder={form.kind === "image" ? "ghcr.io/org/app:latest" : form.kind === "git-deploykey" ? "git@git.example.com:org/app.git" : "https://git.example.com/org/app.git"} />
        </div>
        {creating && form.kind === "git-deploykey" && <div className="space-y-2">
          {key ? <>
            <Label htmlFor="source-public-key">{t.codeSources.publicKey}</Label>
            <Textarea id="source-public-key" value={key.publicKey} readOnly rows={2} />
            <Button variant="outline" size="sm" onClick={() => void run(async () => { if (await copyText(key.publicKey)) setMessage(t.common.copied); })}>{t.common.copy}</Button>
            <label className="flex items-start gap-2 text-sm"><Checkbox checked={form.installed} onCheckedChange={checked => setForm({ ...form, installed: checked === true })} />{d.installKey}</label>
          </> : <Button variant="outline" disabled={busy || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(form.name) || !form.url.trim()} onClick={() => void run(async () => {
            const suffix = Array.from(crypto.getRandomValues(new Uint8Array(4)), value => value.toString(16).padStart(2, "0")).join("");
            setKey(await deployRequest<DeployKey>("code-sources/deploy-keys", "POST", { label: `${form.name.slice(0, 54)}-${suffix}` }));
          })}><KeyRound />{t.codeSources.issueDeployKey}</Button>}
        </div>}
      </div>}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={() => { setEditor(null); setError(""); }}>{editor ? d.back : t.common.cancel}</Button>
        {editor && <Button variant={editor.kind === "remove" ? "destructive" : "default"} disabled={busy || !formReady} onClick={() => void submit()}>
          {busy ? t.common.working : editor.kind === "remove" ? d.sourceRemove : t.common.confirm}</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
