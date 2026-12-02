"use client";
import { useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ChevronRight, FolderKey, KeyRound, Layers, Loader2, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonRegion, SkeletonRows } from "@/components/ui/skeleton";
import { WorkspacePageHeading, WorkspaceSectionHeading } from "@/components/workspace-presentation";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { environmentLabel, SecretKeysTable, type ValueTarget } from "./secret-keys-table";
import zh from "@/lib/messages/zh-CN.json";
import en from "@/lib/messages/en-US.json";
import type { SecretEnvironmentItem, SecretGroupItem, SecretItem } from "@/lib/secrets-management";

class RequestFailure extends Error {
  constructor(public detail: { code: string }) { super(detail.code); }
}

async function call(path: string, method: "POST" | "PATCH" | "DELETE", body?: unknown) {
  const response = await fetch("/api/secrets/" + path, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const value = await response.json().catch(() => ({}));
  if (!response.ok || value.code !== 200) {
    const reason = value?.failureCode ?? value?.data?.code ?? value?.message ?? value?.msg ?? value?.error ?? "REQUEST_FAILED";
    throw new RequestFailure({ code: typeof reason === "string" ? reason : "REQUEST_FAILED" });
  }
}

type Editor =
  | { kind: "group" }
  | { kind: "secret"; group: string }
  | ({ kind: "value" } & ValueTarget)
  | { kind: "environments" }
  | { kind: "add-environment" }
  | { kind: "edit-environment" | "delete-environment"; environment: SecretEnvironmentItem }
  | { kind: "delete-group"; group: string }
  | { kind: "delete-secret"; secret: SecretItem }
  | { kind: "promote-shared"; secret: SecretItem }
  | { kind: "metadata"; secret: SecretItem };

export type SecretsView = (
  | { kind: "groups"; groups: SecretGroupItem[] }
  | { kind: "keys"; group: SecretGroupItem; secrets: SecretItem[] }
) & { environments: SecretEnvironmentItem[] };

const emptyForm = { name: "", description: "", keyName: "", note: "", label: "", value: "" };
const validEnvironmentName = /^[a-z][a-z0-9-]{0,62}$/;

export function SecretsManager({
  view, canWrite, canRotate, locale,
}: {
  view: SecretsView;
  canWrite: boolean; canRotate: boolean; locale: string;
}) {
  const t = (locale === "zh-CN" ? zh : en).secretsUi;
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [editor, setEditor] = useState<Editor | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState(emptyForm);
  const locked = busy || refreshing;

  function open(kind: Editor) {
    setForm(kind.kind === "edit-environment" ? { ...emptyForm, label: kind.environment.label ?? "" } : emptyForm);
    setError(null);
    setEditor(kind);
  }

  function closeEditor() {
    setEditor(null);
    setForm(emptyForm);
    setError(null);
  }

  function refresh() {
    startRefresh(() => router.refresh());
  }

  async function submit() {
    if (!editor || editor.kind === "environments" || locked) return;
    setBusy(true);
    setError(null);
    try {
      if (editor.kind === "group") await call("groups", "POST", { name: form.name, description: form.description || undefined });
      else if (editor.kind === "secret") await call(`groups/${editor.group}/secrets`, "POST", { keyName: form.keyName, note: form.note || undefined });
      else if (editor.kind === "value")
        await call(`groups/${editor.secret.groupName}/secrets/${editor.secret.keyName}/${editor.rotate ? "rotate" : "values"}`, "POST", { env: editor.environment.name, value: form.value });
      else if (editor.kind === "delete-group") await call(`groups/${editor.group}`, "DELETE");
      else if (editor.kind === "delete-secret") await call(`groups/${editor.secret.groupName}/secrets/${editor.secret.keyName}`, "DELETE");
      else if (editor.kind === "promote-shared") await call(`groups/${editor.secret.groupName}/secrets/${editor.secret.keyName}/promote`, "POST");
      else if (editor.kind === "metadata") await call(`groups/${editor.secret.groupName}/secrets/${editor.secret.keyName}`, "PATCH", { label: form.label, note: form.note });
      else if (editor.kind === "add-environment") await call("environments", "POST", { name: form.name, label: form.label.trim() });
      else if (editor.kind === "edit-environment") await call(`environments/${editor.environment.name}`, "PATCH", { label: form.label.trim() });
      else if (editor.kind === "delete-environment") await call(`environments/${editor.environment.name}`, "DELETE");
      if (editor.kind === "add-environment" || editor.kind === "edit-environment" || editor.kind === "delete-environment") open({ kind: "environments" });
      else closeEditor();
      refresh();
    } catch (e) {
      setError(e instanceof RequestFailure ? e.detail.code : "REQUEST_FAILED");
      setTimeout(() => errorRef.current?.focus(), 0);
    } finally {
      setBusy(false);
    }
  }

  const addGroup = canWrite && <Button size="sm" disabled={locked} onClick={() => open({ kind: "group" })}><Plus className="size-4" />{t.newGroup}</Button>;
  const addKey = view.kind === "keys" && canWrite && (
    <Button size="sm" disabled={locked} onClick={() => open({ kind: "secret", group: view.group.name })}><Plus className="size-4" />{t.newKey}</Button>
  );
  const environmentList = <Button variant="outline" size="sm" disabled={locked} onClick={() => open({ kind: "environments" })}>
    <Layers aria-hidden="true" className="size-4" />{canWrite ? t.manageEnvironments : t.environments}
  </Button>;
  const isEnvironmentEdit = editor?.kind === "add-environment" || editor?.kind === "edit-environment" || editor?.kind === "delete-environment";
  const errorText = error && (Object.hasOwn(t.errors, error) ? t.errors[error as keyof typeof t.errors] : error);
  const dialogTitle = editor?.kind === "group" ? t.newGroup : editor?.kind === "secret" ? t.newKey :
    editor?.kind === "value" ? (editor.secret.envs.some(env => env.env === editor.environment.name) ? t.editValue : t.setValue) :
    editor?.kind === "environments" ? t.environments : editor?.kind === "add-environment" ? t.addEnvironment :
    editor?.kind === "edit-environment" ? t.editEnvironment : editor?.kind === "delete-environment" ? t.deleteEnvironment :
    editor?.kind === "delete-group" ? t.deleteGroup : editor?.kind === "promote-shared" ? t.promoteShared : editor?.kind === "metadata" ? t.editMetadata : t.deleteSecret;

  return (
    <div className="space-y-6">
      {view.kind === "groups" ? <WorkspacePageHeading title={t.title} description={t.description} /> : (
        <div className="space-y-3 [overflow-wrap:anywhere]">
          <Link href="/secrets" className="inline-flex items-center gap-1.5 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <ArrowLeft className="size-4" aria-hidden="true" />{t.backToGroups}
          </Link>
          <WorkspacePageHeading title={view.group.name} description={view.group.description ?? undefined} />
        </div>
      )}
      {!canWrite && !canRotate && <Alert><AlertDescription>{t.readOnly}</AlertDescription></Alert>}

      {view.kind === "groups" ? (
        <Card>
          <WorkspaceSectionHeading title={t.groups} description={t.groupsHint} actions={
            <>{environmentList}{view.groups.length > 0 && addGroup}</>
          } />
          <CardContent>
            {refreshing ? <SkeletonRegion label={t.loadingGroups}><SkeletonRows /></SkeletonRegion>
              : view.groups.length === 0 ? <EmptyState icon={<FolderKey />} title={t.noGroups} description={canWrite ? t.noGroupsHint : undefined} action={addGroup} /> : (
              <ul className="divide-y overflow-hidden rounded-lg border">
                {view.groups.map(group => (
                  <li key={group.groupId} className="flex min-w-0 items-center gap-2 px-3 sm:px-4">
                    <Link href={`/secrets/${encodeURIComponent(group.name)}`} aria-labelledby={`group-${group.groupId}`}
                      className="group flex min-w-0 flex-1 items-center gap-3 rounded-md py-3 pr-1.5 focus-visible:outline-2 focus-visible:outline-ring">
                      <span className="grid size-9 shrink-0 place-items-center rounded-md border bg-muted/40 text-muted-foreground">
                        <FolderKey className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span id={`group-${group.groupId}`} className="block text-sm font-medium [overflow-wrap:anywhere] group-hover:underline">{group.name}</span>
                        {group.description && <span className="mt-0.5 block text-sm text-muted-foreground [overflow-wrap:anywhere]">{group.description}</span>}
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </Link>
                    {canWrite && (
                      <Button variant="ghost" size="icon-sm" aria-label={`${t.deleteGroup}: ${group.name}`} disabled={locked}
                        onClick={() => open({ kind: "delete-group", group: group.name })}>
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <WorkspaceSectionHeading title={t.keys} description={t.keysHint} actions={
            <>
              <Button variant="outline" size="sm" disabled={locked} onClick={refresh}><RefreshCw className="size-4" />{t.refresh}</Button>
              {environmentList}
              {view.secrets.length > 0 && addKey}
            </>
          } />
          <CardContent aria-busy={refreshing}>
            {view.secrets.length > 0 ? (
              <SecretKeysTable secrets={view.secrets} environments={view.environments} t={t} canWrite={canWrite} canRotate={canRotate} locked={locked}
                onEdit={target => open({ kind: "value", ...target })} onDelete={secret => open({ kind: "delete-secret", secret })}
                onPromote={canWrite ? secret => open({ kind: "promote-shared", secret }) : undefined}
                onEditMetadata={canWrite ? secret => { setForm({ ...emptyForm, label: secret.label ?? "", note: secret.note ?? "" }); setError(null); setEditor({ kind: "metadata", secret }); } : undefined} />
            ) : refreshing ? <SkeletonRegion label={t.loadingKeys}><SkeletonRows /></SkeletonRegion>
              : <EmptyState icon={<KeyRound />} title={t.noKeys} description={canWrite ? t.noKeysHint : undefined} action={addKey} />}
          </CardContent>
        </Card>
      )}

      <Dialog open={editor !== null} onOpenChange={(v) => { if (!v && !busy) closeEditor(); }}>
        <DialogContent closeDisabled={busy}>
          <DialogHeader>
            <DialogTitle>{dialogTitle}</DialogTitle>
            <DialogDescription>
              {editor?.kind === "value" ? t.writeOnlyHint :
               editor?.kind === "environments" ? t.environmentsHint :
               editor?.kind === "delete-environment" ? t.deleteEnvironmentHint.replace("{name}", environmentLabel(editor.environment, t)) :
               editor?.kind === "delete-group" ? t.deleteGroupHint :
               editor?.kind === "promote-shared" ? t.promoteSharedHint :
               editor?.kind === "delete-secret" ? (editor.secret.usages.length ? t.errors.SECRET_IN_USE : t.deleteSecretHint) : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {errorText && <Alert variant="destructive"><AlertDescription ref={errorRef} tabIndex={-1}>{errorText}</AlertDescription></Alert>}
            {editor?.kind === "environments" && (
              <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-md border" aria-busy={refreshing}>
                {view.environments.map(environment => {
                  const label = environmentLabel(environment, t);
                  return <li key={environment.name} className="flex items-center gap-2 px-3 py-2">
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      <p className="text-sm font-medium">{label}</p>
                      {label !== environment.name && <code className="text-xs text-muted-foreground">{environment.name}</code>}
                    </div>
                    {canWrite && <>
                      <Button variant="ghost" size="icon-sm" disabled={locked} aria-label={`${t.editEnvironment}: ${label}`}
                        onClick={() => open({ kind: "edit-environment", environment })}><Pencil className="size-4" aria-hidden="true" /></Button>
                      {environment.name !== "default" && !environment.inUse &&
                        <Button variant="ghost" size="icon-sm" disabled={locked} aria-label={`${t.deleteEnvironment}: ${label}`}
                          onClick={() => open({ kind: "delete-environment", environment })}><Trash2 className="size-4" aria-hidden="true" /></Button>}
                    </>}
                  </li>;
                })}
              </ul>
            )}
            {(editor?.kind === "add-environment" || editor?.kind === "edit-environment") && (<>
              <div className="space-y-1"><Label htmlFor="e-name">{t.environmentName}</Label>
                <Input id="e-name" value={editor.kind === "edit-environment" ? editor.environment.name : form.name}
                  readOnly={editor.kind === "edit-environment"} maxLength={63} placeholder="staging" autoCapitalize="none" spellCheck={false}
                  onChange={e => setForm({ ...form, name: e.target.value })} />
                <p className="text-xs text-muted-foreground">{t.environmentNameHint}</p>
              </div>
              <div className="space-y-1"><Label htmlFor="e-label">{t.environmentLabel}</Label>
                <Input id="e-label" value={form.label} maxLength={80} onChange={e => setForm({ ...form, label: e.target.value })} /></div>
            </>)}
            {editor?.kind === "group" && (<>
              <div className="space-y-1"><Label htmlFor="g-name">{t.groupName}</Label>
                <Input id="g-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="ai-providers" /></div>
              <div className="space-y-1"><Label htmlFor="g-desc">{t.groupDescription}</Label>
                <Input id="g-desc" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
            </>)}
            {editor?.kind === "secret" && (<>
              <div className="space-y-1"><Label htmlFor="s-key">{t.keyName}</Label>
                <Input id="s-key" value={form.keyName} onChange={(e) => setForm({ ...form, keyName: e.target.value })} placeholder="OPENAI_API_KEY" /></div>
              <div className="space-y-1"><Label htmlFor="s-label">{t.displayName}</Label>
                <Input id="s-label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder={t.displayNameHint} /></div>
              <div className="space-y-1"><Label htmlFor="s-note">{t.note}</Label>
                <Input id="s-note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
            </>)}
            {editor?.kind === "metadata" && (<>
              <div className="space-y-1"><Label htmlFor="m-label">{t.displayName}</Label>
                <Input id="m-label" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder={t.displayNameHint} /></div>
              <div className="space-y-1"><Label htmlFor="m-note">{t.note}</Label>
                <Input id="m-note" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></div>
            </>)}
            {editor?.kind === "value" && (<>
              <dl className="grid gap-2 rounded-md border bg-muted/25 p-3 text-sm [overflow-wrap:anywhere]">
                <div><dt className="text-xs text-muted-foreground">{t.keyName}</dt><dd><code>{editor.secret.keyName}</code></dd></div>
                <div><dt className="text-xs text-muted-foreground">{t.env}</dt>
                  <dd>{environmentLabel(editor.environment, t)}
                    {environmentLabel(editor.environment, t) !== editor.environment.name &&
                      <code className="ml-2 text-xs text-muted-foreground">{editor.environment.name}</code>}</dd></div>
              </dl>
              <div className="space-y-1"><Label htmlFor="v-value">{t.value}</Label>
                <Input id="v-value" type="password" autoComplete="new-password" maxLength={8192} value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></div>
            </>)}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={isEnvironmentEdit ? () => open({ kind: "environments" }) : closeEditor}>
              {editor?.kind === "environments" ? t.close : t.cancel}
            </Button>
            {editor?.kind === "environments" ? (canWrite && <Button disabled={locked} onClick={() => open({ kind: "add-environment" })}>
              <Plus className="size-4" aria-hidden="true" />{t.addEnvironment}
            </Button>) : <Button variant={editor?.kind.startsWith("delete-") ? "destructive" : "default"} disabled={locked ||
              (editor?.kind === "delete-secret" && editor.secret.usages.length > 0) ||
              (editor?.kind === "group" && !form.name) ||
              (editor?.kind === "secret" && !form.keyName) ||
              (editor?.kind === "value" && !form.value) ||
              (editor?.kind === "add-environment" && !validEnvironmentName.test(form.name))}
              onClick={submit}>
              {busy && <Loader2 className="size-4 animate-spin" />}{editor?.kind === "promote-shared" ? t.promoteSharedConfirm : t.confirm}
            </Button>}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
