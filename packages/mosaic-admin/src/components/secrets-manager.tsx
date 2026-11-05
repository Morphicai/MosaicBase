"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { KeyRound, Loader2, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import zh from "@/lib/messages/zh-CN.json";
import en from "@/lib/messages/en-US.json";
import type { SecretGroupItem, SecretItem } from "@/lib/secrets-management";

class RequestFailure extends Error {
  constructor(public detail: { code: string }) { super(detail.code); }
}

async function call(path: string, method = "GET", body?: unknown) {
  const response = await fetch("/api/secrets/" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok || value.code !== 200) {
    const reason = value?.data?.code ?? value?.msg ?? value?.error ?? "REQUEST_FAILED";
    throw new RequestFailure({ code: typeof reason === "string" ? reason : "REQUEST_FAILED" });
  }
  return value.data;
}

type Editor =
  | { kind: "group" }
  | { kind: "secret" }
  | { kind: "value"; secret: SecretItem; rotate: boolean }
  | { kind: "delete-group"; group: string }
  | { kind: "delete-secret"; secret: SecretItem }
  | null;

export function SecretsManager({
  initial, initialSecrets, activeGroup, canWrite, canRotate, locale,
}: {
  initial: SecretGroupItem[]; initialSecrets: SecretItem[]; activeGroup: string | null;
  canWrite: boolean; canRotate: boolean; locale: string;
}) {
  const t = (locale === "zh-CN" ? zh : en).secretsUi;
  const router = useRouter();
  const [groups] = useState(initial);
  const [secrets, setSecrets] = useState(initialSecrets);
  const [editor, setEditor] = useState<Editor>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState({ name: "", description: "", keyName: "", note: "", env: "", value: "" });

  function open(kind: Editor) {
    setForm({ name: "", description: "", keyName: "", note: "", env: "", value: "" });
    setError(null);
    setEditor(kind);
  }

  async function refreshSecrets(group: string) {
    setSecrets(await call(`groups/${group}/secrets`));
  }

  async function submit() {
    if (!editor) return;
    setBusy(true);
    setError(null);
    try {
      if (editor.kind === "group") await call("groups", "POST", { name: form.name, description: form.description || undefined });
      else if (editor.kind === "secret") await call(`groups/${activeGroup}/secrets`, "POST", { keyName: form.keyName, note: form.note || undefined });
      else if (editor.kind === "value")
        await call(`groups/${activeGroup}/secrets/${editor.secret.keyName}/${editor.rotate ? "rotate" : "values"}`, "POST", { env: form.env, value: form.value });
      else if (editor.kind === "delete-group") await call(`groups/${editor.group}`, "DELETE");
      else if (editor.kind === "delete-secret") await call(`groups/${activeGroup}/secrets/${editor.secret.keyName}`, "DELETE");
      setEditor(null);
      if (editor.kind === "group" || editor.kind === "delete-group") router.refresh();
      else if (activeGroup) await refreshSecrets(activeGroup);
    } catch (e) {
      setError(e instanceof RequestFailure ? e.detail.code : "REQUEST_FAILED");
      setTimeout(() => errorRef.current?.focus(), 0);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t.title}</h1>
        <p className="text-sm text-muted-foreground">{t.description}</p>
      </div>
      {!canWrite && <Alert><AlertDescription>{t.readOnly}</AlertDescription></Alert>}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <div><CardTitle>{t.groups}</CardTitle><CardDescription>{t.groupsHint}</CardDescription></div>
          {canWrite && <Button size="sm" onClick={() => open({ kind: "group" })}><Plus className="size-4" />{t.newGroup}</Button>}
        </CardHeader>
        <CardContent>
          {groups.length === 0 ? <p className="text-sm text-muted-foreground">{t.noGroups}</p> : (
            <div className="flex flex-wrap gap-2">
              {groups.map((g) => (
                <div key={g.groupId} className="flex items-center gap-1">
                  <Button variant={g.name === activeGroup ? "default" : "outline"} size="sm"
                    onClick={() => router.push(`/secrets?group=${g.name}`)}>
                    <KeyRound className="size-3.5" />{g.name}
                  </Button>
                  {canWrite && (
                    <Button variant="ghost" size="icon" className="size-7" aria-label={t.deleteGroup}
                      onClick={() => open({ kind: "delete-group", group: g.name })}>
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {activeGroup && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <div><CardTitle>{activeGroup}</CardTitle><CardDescription>{t.keysHint}</CardDescription></div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => activeGroup && refreshSecrets(activeGroup)}><RefreshCw className="size-4" />{t.refresh}</Button>
              {canWrite && <Button size="sm" onClick={() => open({ kind: "secret" })}><Plus className="size-4" />{t.newKey}</Button>}
            </div>
          </CardHeader>
          <CardContent>
            {secrets.length === 0 ? <p className="text-sm text-muted-foreground">{t.noKeys}</p> : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t.keyName}</TableHead><TableHead>{t.note}</TableHead>
                    <TableHead>{t.envs}</TableHead><TableHead className="w-40">{t.actions}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {secrets.map((s) => (
                    <TableRow key={s.secretId}>
                      <TableCell className="font-mono text-xs">{s.keyName}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{s.note || "—"}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {s.envs.length === 0 ? <span className="text-xs text-muted-foreground">{t.noValue}</span> :
                            s.envs.map((e) => <Badge key={e.env} variant="secondary">{e.env} · v{e.version}</Badge>)}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          {canWrite && <Button variant="outline" size="sm" onClick={() => open({ kind: "value", secret: s, rotate: false })}>{t.writeValue}</Button>}
                          {canRotate && <Button variant="outline" size="sm" onClick={() => open({ kind: "value", secret: s, rotate: true })}>{t.rotate}</Button>}
                          {canWrite && <Button variant="ghost" size="icon" className="size-8" aria-label={t.deleteSecret}
                            onClick={() => open({ kind: "delete-secret", secret: s })}><Trash2 className="size-3.5" /></Button>}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      <Dialog open={editor !== null} onOpenChange={(v) => { if (!v) setEditor(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editor?.kind === "group" ? t.newGroup : editor?.kind === "secret" ? t.newKey :
               editor?.kind === "value" ? (editor.rotate ? t.rotateValueTitle : t.writeValueTitle) :
               editor?.kind === "delete-group" ? t.deleteGroup : t.deleteSecret}
            </DialogTitle>
            <DialogDescription>
              {editor?.kind === "value" ? t.writeOnlyHint :
               editor?.kind === "delete-group" ? t.deleteGroupHint :
               editor?.kind === "delete-secret" ? t.deleteSecretHint : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {error && <Alert variant="destructive"><AlertDescription ref={errorRef} tabIndex={-1}>{error}</AlertDescription></Alert>}
            {editor?.kind === "group" && (<>
              <div className="space-y-1"><Label htmlFor="g-name">{t.groupName}</Label>
                <Input id="g-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="ai-providers" /></div>
              <div className="space-y-1"><Label htmlFor="g-desc">{t.groupDescription}</Label>
                <Input id="g-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            </>)}
            {editor?.kind === "secret" && (<>
              <div className="space-y-1"><Label htmlFor="s-key">{t.keyName}</Label>
                <Input id="s-key" value={form.keyName} onChange={(e) => setForm({ ...form, keyName: e.target.value })} placeholder="OPENAI_API_KEY" /></div>
              <div className="space-y-1"><Label htmlFor="s-note">{t.note}</Label>
                <Input id="s-note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
            </>)}
            {editor?.kind === "value" && (<>
              <div className="space-y-1"><Label htmlFor="v-env">{t.env}</Label>
                <Input id="v-env" value={form.env} onChange={(e) => setForm({ ...form, env: e.target.value })} placeholder="prod" /></div>
              <div className="space-y-1"><Label htmlFor="v-value">{t.value}</Label>
                <Input id="v-value" type="password" autoComplete="off" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></div>
            </>)}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditor(null)}>{t.cancel}</Button>
            <Button disabled={busy ||
              (editor?.kind === "group" && !form.name) ||
              (editor?.kind === "secret" && !form.keyName) ||
              (editor?.kind === "value" && (!form.env || !form.value))}
              onClick={submit}>
              {busy && <Loader2 className="size-4 animate-spin" />}{t.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
