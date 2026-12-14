"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { applicationDeploymentHref, managedRepositoryLabel, repositoryRegistrationHref } from "@/lib/delivery-workspace";
import { GitBranch, KeyRound } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Dictionary } from "@/lib/dictionary";
import type { CreateReceipt, GitHubAppFlowItem, GitHubAppStart, RepositoryConnectionItem, RepositoryDetail, RepositoryDiscovery, RepositoryItem } from "@/lib/repository-management";

const root = "/api/deploy/repositories";
async function api<T>(path = "", method = "GET", data?: unknown): Promise<T> {
  const response = await fetch(root + path, { method, cache: "no-store",
    ...(data !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : {}) });
  const value = await response.json();
  if (!response.ok) throw new Error(value.failureCode || value.message || value.error || "unavailable");
  return value as T;
}

interface Props {
  initial: { connections: RepositoryConnectionItem[]; repositories: RepositoryItem[]; githubFlows: GitHubAppFlowItem[] };
  targets: { targetId: string; name: string }[];
  labels: Dictionary["repositoryUi"]; canWrite: boolean; canConnect: boolean; githubFlowId?: string; returnTo?: string;
}

export function RepositoriesManager({ initial, targets, labels: t, canWrite, canConnect, githubFlowId, returnTo }: Props) {
  const [connectionEditor, setConnectionEditor] = useState<{ kind: "edit" | "credential"; connection: RepositoryConnectionItem } | null>(null);
  const [data, setData] = useState(initial);
  const [connectionId, setConnectionId] = useState(initial.connections.find(item => item.enabled)?.id ?? "");
  const connection = data.connections.find(item => item.id === connectionId);
  const [selectedNamespace, setNamespace] = useState("");
  const namespaceId = connection?.namespaces.some(ns => ns.id === selectedNamespace) ? selectedNamespace : connection?.namespaces[0]?.id ?? "";
  const [discovery, setDiscovery] = useState<RepositoryDiscovery | null>(null);
  const [repository, setRepository] = useState<RepositoryDetail | null>(null);
  const [manifest, setManifest] = useState("");
  const [confirmUnbind, setConfirmUnbind] = useState(false);
  const [commits, setCommits] = useState<{ sha: string; title: string }[] | null>(null);
  const [receipt, setReceipt] = useState<CreateReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [showConnectionForm, setShowConnectionForm] = useState(false);
  const [showGitHubForm, setShowGitHubForm] = useState(false);
  const [restartGitHub, setRestartGitHub] = useState<GitHubAppFlowItem | null>(null);
  const [openGitHub, setOpenGitHub] = useState(githubFlowId ?? "");
  const [githubError, setGithubError] = useState<{ id: string; message: string } | null>(null);
  const [confirmation, setConfirmation] = useState<{ id: string; action: "cancel" | "disable" | "enable" } | { id: string; action: "archive"; label: string } | null>(null);
  const requests = useRef(new Map<string, string>());
  const unknown = t.failed;
  const stateLabels: Record<string, string> = {
    pending: t.pending, registered: t.registered,
    verified: t.verified, revoked: t.revoked, "revoke-pending": t.revokeUnconfirmed,
  };
  const errors: Record<string, string> = {
    REPO_NAME_TAKEN: t.nameTaken,
    REPO_NAMESPACE_NOT_ALLOWED: t.outOfScope,
    MANAGED_REPOSITORY_IN_USE: t.inUse,
    REPO_CONNECTION_DISABLED: t.disabledConnection,
    GITHUB_APP_CREDENTIAL_SAVE_FAILED: t.githubCredentialSaveFailed,
    GITHUB_APP_INSTALLATION_SCOPE_MISMATCH: t.githubScopeMismatch,
    GITHUB_APP_FLOW_EXPIRED: t.githubExpired,
    GITHUB_APP_FLOW_CANCELLED: t.githubCancelled,
    GITHUB_APP_ARCHIVED: t.githubArchived,
    GITHUB_APP_ARCHIVE_IN_USE: t.githubArchiveInUse,
    GITHUB_APP_ARCHIVE_NOT_READY: t.githubArchiveNotReady,
    GITHUB_APP_FLOW_STATE_INVALID: t.githubStateChanged,
    GITHUB_APP_FLOW_IN_PROGRESS: t.githubInProgress,
    GITHUB_APP_FLOW_UNCONFIRMED: t.githubUnconfirmed,
    GITHUB_APP_CALLBACK_ADDRESS_CHANGED: t.githubCallbackAddressChanged,
    GITHUB_APP_INSTALLATION_INVALID: t.githubInstallationInvalid,
    GITHUB_APP_INSTALLATION_CHANGED: t.githubInstallationInvalid,
    GITHUB_APP_PERMISSIONS_INSUFFICIENT: t.githubPermissions,
    GITHUB_APP_REVOKED: t.githubRevoked,
    REPO_CONNECTION_NAME_TAKEN: t.nameTaken,
    SETUP_CAPABILITY_UNSUPPORTED: t.githubOriginUnavailable,
    GITHUB_APP_NAMESPACE_CHANGE_UNSUPPORTED: t.scopeFixedOnGitHub,
    REPO_NAMESPACE_IDENTITY_UNVERIFIED: t.namespaceUnverified,
    INVALID_REPO_NAMESPACES: t.allowedNamespaces,
    REPO_CONNECTION_IDENTITY_CHANGED: t.identityChanged,
  };
  async function run(work: () => Promise<void>, githubId?: string) {
    setBusy(true); setError(""); setGithubError(null);
    try { await work(); }
    catch (reason) {
      const message = reason instanceof Error ? errors[reason.message] ?? unknown : unknown;
      if (githubId) setGithubError({ id: githubId, message });
      else setError(message);
    } finally { setBusy(false); }
  }
  async function reload() {
    const [connections, repositories, githubFlows] = await Promise.all([api<RepositoryConnectionItem[]>("/connections"), api<RepositoryItem[]>(),
      canConnect ? api<GitHubAppFlowItem[]>("/github/flows") : Promise.resolve([])]);
    setData({ connections, repositories, githubFlows });
    return connections;
  }
  async function openRepository(id: string, reset = true) {
    const detail = await api<RepositoryDetail>("/" + id);
    setRepository(detail);
    if (reset) { setCommits(null); setManifest(""); setConfirmUnbind(false); }
  }
  async function discover(page = 1) {
    setDiscovery(await api<RepositoryDiscovery>("/connections/" + connectionId + "/discover?" + new URLSearchParams({ namespaceId, page: String(page) })));
  }
  const split = (value: FormDataEntryValue | null) => String(value ?? "").split(/[,\s]+/).filter(Boolean);
  const flowStates: Record<string, string> = { creating: t.githubCreating, converting: t.githubCreating, created: t.githubCreated,
    installing: t.githubInProgress, installed: t.githubInstalled, revoked: t.githubRevoked, disabled: t.githubDisabled, expired: t.githubExpired, cancelled: t.githubCancelled, unconfirmed: t.githubUnconfirmed };
  function openGitHubManifest(result: GitHubAppStart) {
    const form = document.createElement("form");
    form.method = "POST"; form.action = result.creationUrl;
    const manifest = document.createElement("input"); manifest.type = "hidden"; manifest.name = "manifest"; manifest.value = JSON.stringify(result.manifest);
    form.appendChild(manifest); document.body.appendChild(form); form.submit();
  }

  const date = (value: string | null) => value ? new Date(value).toLocaleString() : "—";
  function toggleGitHubConnection(id: string, enabled: boolean) {
    setGithubError(null);
    setConfirmation({ id, action: enabled ? "disable" : "enable" });
  }
  function startAgain(flow: GitHubAppFlowItem) {
    setRestartGitHub(flow);
    setShowGitHubForm(true);
    requestAnimationFrame(() => document.getElementById("github-app-create")?.scrollIntoView({ block: "nearest" }));
  }

  const edited = connectionEditor && connectionEditor.connection.id === connection?.id ? connectionEditor : null;
  const editedConnection = edited?.connection;
  const githubConfirmation = {
    cancel: { title: t.githubCancel, hint: t.githubCancelHint },
    disable: { title: t.disable, hint: t.githubDisableHint },
    enable: { title: t.githubRestore, hint: t.githubRestoreHint },
    archive: { title: t.githubArchive, hint: t.githubArchiveHint },
  };

  return <div className="space-y-6">
    <div className="space-y-2">
      <h1 className="text-2xl font-semibold">{t.title}</h1>
      <p className="text-sm text-muted-foreground">{t.intro}</p>
    </div>
    {error && <p role="alert" className="rounded-md border border-destructive/40 p-3 text-sm text-destructive">{error}</p>}
    {returnTo && (() => {
      const ready = data.repositories.length > 0 || data.connections.some(row => row.enabled && row.lastCheckCode === "IDENTITY_VERIFIED");
      return <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 p-3 text-sm">
        <span>{ready ? t.returnHintReady : t.returnHintPending}</span>
        {ready && <Button size="sm" asChild><Link href={returnTo}>{t.returnToRegister}</Link></Button>}
      </div>;
    })()}
    <AlertDialog open={!!confirmation} onOpenChange={open => { if (!open && !busy) setConfirmation(null); }}>
      {confirmation && <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{githubConfirmation[confirmation.action].title}</AlertDialogTitle>
          <AlertDialogDescription>
            {confirmation.action === "archive" && <strong className="mb-1 block">{confirmation.label}</strong>}
            {githubConfirmation[confirmation.action].hint}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {githubError?.id === confirmation.id && <p role="alert" className="text-sm text-destructive">{githubError.message}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t.githubClose}</AlertDialogCancel>
          <Button variant={confirmation.action === "enable" ? "default" : "destructive"} disabled={busy} onClick={() => void run(async () => {
            if (confirmation.action === "cancel") await api("/github/flows/" + confirmation.id + "/cancel", "POST");
            else if (confirmation.action === "archive") await api("/github/flows/" + confirmation.id, "DELETE");
            else await api("/connections/" + confirmation.id, "PATCH", { enabled: confirmation.action === "enable" });
            const connections = await reload();
            if (confirmation.action === "archive" && !connections.some(row => row.id === connectionId)) {
              setConnectionId(connections.find(row => row.enabled)?.id ?? "");
              setNamespace(""); setDiscovery(null); setReceipt(null);
            }
            setConfirmation(null);
          }, confirmation.id)}>{t.githubConfirm}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>}
    </AlertDialog>

    <Card><CardHeader><CardTitle>{t.connections}</CardTitle></CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <label className="min-w-48 flex-1 space-y-1 text-sm">{t.connection}
            <Select value={connectionId} onValueChange={value => { setConnectionId(value); setNamespace(""); setDiscovery(null); setReceipt(null); }}>
              <SelectTrigger className="w-full" aria-label={t.connection}><SelectValue placeholder={t.selectConnection} /></SelectTrigger>
              <SelectContent>{data.connections.map(row => <SelectItem key={row.id} value={row.id}>{row.name} · {row.provider}{row.enabled ? "" : t.disabledSuffix}</SelectItem>)}</SelectContent>
            </Select></label>
          <label className="min-w-48 flex-1 space-y-1 text-sm">{t.namespace}
            <Select value={namespaceId} onValueChange={value => { setNamespace(value); setDiscovery(null); setReceipt(null); }}>
              <SelectTrigger className="w-full" aria-label={t.namespace}><SelectValue placeholder={t.selectNamespace} /></SelectTrigger>
              <SelectContent>{connection?.namespaces.map(ns => <SelectItem key={ns.id} value={ns.id}>{ns.path}</SelectItem>)}</SelectContent>
            </Select></label>
          <Button type="button" variant="outline" disabled={busy || !connection?.enabled || !namespaceId} onClick={() => void run(() => discover())}>{t.discover}</Button>
          {canConnect && <Button type="button" variant="outline" onClick={() => setShowConnectionForm(v => !v)}>{t.newConnection}</Button>}
          {canConnect && <Button type="button" variant="outline" onClick={() => setShowGitHubForm(v => !v)}>{t.githubConnect}</Button>}
        </div>
        {connection && <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>{connection.identityName} · {connection.baseUrl}</span>
          {connection.lastCheckCode && <Badge variant="outline">{connection.lastCheckCode === "IDENTITY_VERIFIED" ? t.identityVerified : connection.lastCheckCode}</Badge>}
          {canWrite && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => { await api("/connections/" + connection.id + "/probe", "POST"); await reload(); })}>{t.checkConnection}</Button>}
          {canConnect && <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
            if (connection.provider === "github") toggleGitHubConnection(connection.id, connection.enabled);
            else void run(async () => { await api("/connections/" + connection.id, "PATCH", { enabled: !connection.enabled }); await reload(); });
          }}>{connection.enabled ? t.disable : t.enable}</Button>}
          {canConnect && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConnectionEditor({ kind: "edit", connection })}>{t.editConnection}</Button>}
          {canConnect && connection.provider !== "github" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConnectionEditor({ kind: "credential", connection })}>{t.updateCredential}</Button>}
        </div>}
        {edited?.kind === "edit" && editedConnection && <form key={"edit-" + editedConnection.id} className="grid gap-3 rounded-md border p-4 sm:grid-cols-2" onSubmit={event => {
          event.preventDefault(); const fields = new FormData(event.currentTarget);
          void run(async () => {
            await api("/connections/" + editedConnection!.id, "PATCH", { operatorIds: split(fields.get("operatorIds")),
              ...(editedConnection!.provider === "github" ? {} : { namespaces: split(fields.get("namespaces")) }) });
            await reload(); setConnectionEditor(null);
          });
        }}>
          <label className="space-y-1 text-sm">{t.editConnection} · {editedConnection.name}<Input name="name" value={editedConnection.name} readOnly className="mt-1" /></label>
          <label className="space-y-1 text-sm">{t.operatorIds}<Input name="operatorIds" defaultValue={(editedConnection.operatorIds ?? []).join(", ")} placeholder="12, 23" /></label>
          {editedConnection.provider !== "github" && <label className="space-y-1 text-sm">{t.allowedNamespaces}
            <Input name="namespaces" required defaultValue={editedConnection.namespaces.map(ns => ns.path).join(", ")} />
            <span className="block text-xs text-muted-foreground">{t.editScopeHint}</span></label>}
          <div className="flex gap-2 sm:col-span-2"><Button disabled={busy}>{t.saveConnection}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConnectionEditor(null)}>{t.cancel}</Button></div>
        </form>}
        {edited?.kind === "credential" && editedConnection && <form key={"credential-" + editedConnection.id} className="grid gap-3 rounded-md border p-4 sm:grid-cols-2" onSubmit={event => {
          event.preventDefault(); const fields = new FormData(event.currentTarget);
          void run(async () => {
            await api("/connections/" + editedConnection!.id, "PATCH", { credentialToken: String(fields.get("credentialToken") ?? "") });
            await api("/connections/" + editedConnection!.id + "/probe", "POST");
            await reload(); setConnectionEditor(null);
          });
        }}>
          <label className="space-y-1 text-sm">{t.updateCredential} · {editedConnection.name}<Input name="credentialToken" type="password" autoComplete="new-password" required />
            <span className="block text-xs text-muted-foreground">{t.updateCredentialHint}</span></label>
          <div className="flex gap-2 sm:col-span-2"><Button disabled={busy}>{t.verifySave}</Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => setConnectionEditor(null)}>{t.cancel}</Button></div>
        </form>}
        {canConnect && showConnectionForm && <form className="grid gap-3 rounded-md border p-4 sm:grid-cols-2" onSubmit={event => {
          event.preventDefault(); const form = event.currentTarget; const fields = new FormData(form);
          const input = { name: fields.get("name"), provider: fields.get("provider"), baseUrl: fields.get("baseUrl"), credentialToken: fields.get("credentialToken"),
            namespaces: split(fields.get("namespaces")), operatorIds: split(fields.get("operatorIds")) };
          void run(async () => {
            const created = await api<RepositoryConnectionItem>("/connections", "POST", input);
            await reload(); setConnectionId(created.id); setNamespace(""); setDiscovery(null); form.reset(); setShowConnectionForm(false);
          });
        }}>
          <label className="space-y-1 text-sm">{t.connectionName}<Input name="name" required placeholder="team-forge" /></label>
          <label className="space-y-1 text-sm">{t.provider}<Select name="provider" defaultValue="gitea"><SelectTrigger className="w-full" aria-label={t.provider}><SelectValue /></SelectTrigger><SelectContent><SelectItem value="gitea">Gitea</SelectItem><SelectItem value="gitlab">GitLab</SelectItem></SelectContent></Select></label>
          <label className="space-y-1 text-sm">{t.instanceUrl}<Input name="baseUrl" required type="url" placeholder="https://git.example.com" /></label>
          <label className="space-y-1 text-sm">{t.token}<Input name="credentialToken" required type="password" autoComplete="new-password" /></label>
          <label className="space-y-1 text-sm">{t.allowedNamespaces}<Input name="namespaces" required placeholder="team, product/tools" /></label>
          <label className="space-y-1 text-sm">{t.operatorIds}<Input name="operatorIds" placeholder="12, 23" /></label>
          <Button disabled={busy} className="justify-self-start">{t.verifySave}</Button>
        </form>}
        {canConnect && showGitHubForm && <form key={restartGitHub?.id ?? "new"} id="github-app-create" className="grid gap-3 rounded-md border p-4 sm:grid-cols-2" onSubmit={event => {
          event.preventDefault(); const fields = new FormData(event.currentTarget);
          const input = { name: fields.get("name"), organization: fields.get("organization"),
            webhookEnabled: fields.get("webhookEnabled") === "on", operatorIds: split(fields.get("operatorIds")) };
          void run(async () => openGitHubManifest(await api<GitHubAppStart>("/github/flows", "POST", input)));
        }}>
          <div className="space-y-1 text-sm sm:col-span-2"><p className="font-medium">{t.githubApp}</p><p className="text-muted-foreground">{t.githubFlowIntro}</p></div>
          <label className="space-y-1 text-sm">{t.connectionName}<Input name="name" required placeholder="acme-github" defaultValue={restartGitHub?.name} /></label>
          <label className="space-y-1 text-sm">{t.githubOrganization}<Input name="organization" required placeholder="acme" defaultValue={restartGitHub?.organization} /></label>
          <label className="space-y-1 text-sm sm:col-span-2">{t.operatorIds}<Input name="operatorIds" placeholder="12, 23" /></label>
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input name="webhookEnabled" type="checkbox" defaultChecked={restartGitHub ? restartGitHub.webhookMode === "webhook" : false} />{t.githubWebhookEnabled}</label>
          <Button disabled={busy} className="justify-self-start">{t.githubConnect}</Button>
        </form>}
        {canConnect && data.githubFlows.length > 0 && <div className="space-y-2 rounded-md border p-4">
          <h2 className="text-sm font-medium">{t.githubApp}</h2>
          {data.githubFlows.map(flow => {
            const expanded = openGitHub === flow.id;
            const linked = data.repositories.filter(repo => repo.connectionId === flow.connectionId);
            const mayCancel = flow.canManage && !flow.connectionId && ["creating", "converting", "created", "installing", "unconfirmed"].includes(flow.state);
            return <div key={flow.id} className="space-y-2 rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="ghost" aria-expanded={expanded}
                  onClick={() => setOpenGitHub(expanded ? "" : flow.id)}>{flow.name} · {flow.organization}</Button>
                <Badge variant="outline">{flowStates[flow.state] ?? flow.state}</Badge>
                {flow.canManage && flow.state === "creating" && <Button size="sm" variant="outline" disabled={busy}
                  onClick={() => void run(async () => openGitHubManifest(await api<GitHubAppStart>("/github/flows/" + flow.id + "/creation", "POST")), flow.id)}>{t.githubReopen}</Button>}
                {flow.installUrl && flow.canManage && <Button asChild size="sm" variant="outline"><a href={flow.installUrl} target="_blank" rel="noreferrer">{t.githubInstall}</a></Button>}
                {flow.state === "created" && flow.canManage && !expanded && <Button size="sm" variant="ghost" onClick={() => setOpenGitHub(flow.id)}>{t.githubAlreadyInstalled}</Button>}
                {mayCancel && <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
                  setGithubError(null); setConfirmation({ id: flow.id, action: "cancel" });
                }}>{t.githubCancel}</Button>}
                {["cancelled", "expired"].includes(flow.state) && <Button size="sm" variant="outline" disabled={busy} onClick={() => startAgain(flow)}>{t.githubRestart}</Button>}
                {["cancelled", "expired", "disabled", "revoked"].includes(flow.state) && linked.length === 0 &&
                  <Button size="sm" variant="ghost" disabled={busy} onClick={() => {
                    setGithubError(null); setConfirmation({ id: flow.id, action: "archive", label: `${flow.name} · ${flow.organization}` });
                  }}>{t.githubArchive}</Button>}
              </div>
              {githubError?.id === flow.id && <p role="alert" className="text-destructive">{githubError.message}</p>}
              {flow.lastError && !["cancelled", "expired"].includes(flow.state) && <p className="text-muted-foreground">{errors[flow.lastError] ?? flow.lastError}</p>}
              {expanded && <div className="space-y-3 border-t pt-3">
                <dl className="grid gap-2 sm:grid-cols-2">
                  <div><dt>{t.githubOrganization}</dt><dd>{flow.organization}</dd></div>
                  <div><dt>{t.githubAppId}</dt><dd>{flow.appId ?? "—"}</dd></div>
                  <div><dt>{t.githubInstallationId}</dt><dd>{flow.installationId ?? "—"}</dd></div>
                  <div><dt>{t.githubCheckedAt}</dt><dd>{date(flow.checkedAt)}</dd></div>
                  <div><dt>{t.githubConfiguredAt}</dt><dd>{date(flow.configuredAt)}</dd></div>
                </dl>
                <p className="text-muted-foreground">{flow.webhookMode === "manual" ? t.githubManual : t.githubAutomatic}</p>
                {flow.connectionId && <div className="space-y-2">
                  <p className="font-medium">{t.githubLinkedRepositories}</p>
                  {linked.length ? <ul>{linked.map(repo => <li key={repo.id}>
                    <Button variant="link" size="sm" disabled={busy} onClick={() => void run(() => openRepository(repo.id))}>{repo.path}</Button>
                  </li>)}</ul> : <p className="text-muted-foreground">{t.managedEmpty}</p>}
                  <div className="flex flex-wrap gap-2">
                    {flow.managementUrl && <Button asChild size="sm" variant="outline"><a href={flow.managementUrl} target="_blank" rel="noreferrer">{t.githubManagePermissions}</a></Button>}
                    <Button size="sm" variant="outline" disabled={busy}
                      onClick={() => toggleGitHubConnection(flow.connectionId!, flow.state === "installed")}>
                      {flow.state === "installed" ? t.disable : t.githubRestore}</Button>
                  </div>
                </div>}
                {flow.state === "created" && flow.canManage && <form className="flex flex-wrap items-end gap-2" onSubmit={event => {
                  event.preventDefault();
                  const installationId = String(new FormData(event.currentTarget).get("installationId") ?? "").trim();
                  void run(async () => { await api("/github/flows/" + flow.id + "/verify-installation", "POST", { installationId }); await reload(); }, flow.id);
                }}>
                  <label className="space-y-1">{t.githubInstallationId}<Input name="installationId" inputMode="numeric" pattern="[1-9][0-9]{0,19}" required /></label>
                  <Button size="sm" disabled={busy}>{t.githubVerifyInstallation}</Button>
                  <p className="w-full text-muted-foreground">{t.githubInstallationHint}</p>
                </form>}
              </div>}
            </div>;
          })}
        </div>}
        {canWrite && connection?.enabled && namespaceId && <form className="flex flex-wrap items-end gap-3 border-t pt-3" onSubmit={event => {
          event.preventDefault(); const name = String(new FormData(event.currentTarget).get("name") ?? "");
          const scope = connectionId + ":" + namespaceId + ":" + name;
          const requestId = requests.current.get(scope) ?? crypto.randomUUID();
          requests.current.set(scope, requestId);
          void run(async () => {
            const result = await api<CreateReceipt>("/connections/" + connectionId + "/create", "POST", { namespaceId, name, requestId });
            setReceipt(result); await reload();
            if (result.repositoryId) await openRepository(result.repositoryId);
          });
        }}>
          <label className="min-w-48 space-y-1 text-sm">{t.newRepositoryName}<Input name="name" required pattern="[a-z0-9][a-z0-9-]{0,62}" placeholder="my-service" /></label>
          <Button disabled={busy}>{t.createPrivate}</Button>
        </form>}
        {receipt && <p role="status" className="text-sm text-muted-foreground">{receipt.state === "created" ? t.created :
          receipt.state === "rejected" ? errors[receipt.failureCode ?? ""] ?? t.createRejected :
          <>{t.createUnconfirmed} <Button size="sm" variant="link" disabled={busy} onClick={() => void run(async () =>
            setReceipt(await api<CreateReceipt>("/connections/" + connectionId + "/receipts/" + receipt.id)))}>{t.checkReceipt}</Button></>}</p>}
        {discovery && <div className="space-y-2 border-t pt-3">
          {discovery.items.length === 0 && <p className="text-sm text-muted-foreground">{t.discoveryEmpty}</p>}
          {discovery.items.map(row => {
            const linked = data.repositories.find(repo => repo.connectionId === connectionId && repo.remoteId === row.id);
            return <div key={row.id} className="flex items-center justify-between gap-2 text-sm"><span className="break-all">{row.path}</span>
              {linked ? <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(() => openRepository(linked.id))}>{t.view}</Button> :
                canWrite && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => {
                  const repo = await api<RepositoryItem>("/connections/" + connectionId + "/bind", "POST", { remoteId: row.id });
                  await reload(); await openRepository(repo.id);
                })}>{t.bind}</Button>}</div>;
          })}
          {discovery.nextPage && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => discover(discovery.nextPage!))}>{t.nextPage}</Button>}
        </div>}
      </CardContent>
    </Card>

    <div className="grid gap-4 lg:grid-cols-[minmax(14rem,1fr)_minmax(0,2fr)]">
      <Card><CardHeader><CardTitle>{t.managed}</CardTitle></CardHeader>
        <CardContent className="space-y-2">
        {data.repositories.length === 0 && <p className="text-sm text-muted-foreground">{t.managedEmpty}</p>}
        {data.repositories.map(row => <Button key={row.id} variant={repository?.id === row.id ? "secondary" : "ghost"} aria-pressed={repository?.id === row.id}
          className="h-auto w-full justify-start whitespace-normal break-all text-left" disabled={busy}
          onClick={() => void run(() => openRepository(row.id))}><GitBranch />{managedRepositoryLabel(row)}</Button>)}
        </CardContent>
      </Card>
      {repository && <Card><CardHeader><CardTitle className="break-all">{managedRepositoryLabel(repository)}</CardTitle></CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2 text-sm">
            <p>{repository.description || t.noDescription}</p>
            <p className="break-all text-muted-foreground">{repository.sshUrl}</p>
            <p>{t.defaultBranch}{repository.defaultBranch ?? t.empty}</p>
            {canWrite && <form key={repository.id} className="flex flex-wrap gap-2" onSubmit={event => {
              event.preventDefault(); const description = String(new FormData(event.currentTarget).get("description") ?? "");
              void run(async () => { await api("/" + repository.id, "PATCH", { description }); await openRepository(repository.id, false); });
            }}><Input name="description" className="max-w-72" maxLength={500} defaultValue={repository.description}
              aria-label={t.description} placeholder={t.description} />
              <Button size="sm" variant="outline" disabled={busy}>{t.saveDescription}</Button></form>}
            <div className="flex flex-wrap gap-2">
              {canWrite && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => { await api("/" + repository.id + "/refresh", "POST"); await reload(); await openRepository(repository.id, false); })}>{t.refresh}</Button>}
              {repository.defaultBranch && <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => {
                const result = await api<{ items: { sha: string; title: string }[] }>("/" + repository.id + "/commits?branch=" + encodeURIComponent(repository.defaultBranch!));
                setCommits(result.items);
              })}>{t.commits}</Button>}
            </div>
            {commits?.map(commit => <div key={commit.sha} className="flex items-center justify-between gap-2">
              <span className="break-all"><code>{commit.sha.slice(0, 8)}</code> {commit.title}</span>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                setManifest((await api<{ manifestYaml: string }>("/" + repository.id + "/manifest?sha=" + encodeURIComponent(commit.sha))).manifestYaml);
              })}>{t.manifest}</Button></div>)}
            {manifest && <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md border bg-muted/30 p-3">{manifest}</pre>}
          </div>
          <div className="space-y-2 border-t pt-3">
            <h2 className="flex items-center gap-2 font-medium"><KeyRound className="size-4" />{t.pullGrants}</h2>
            {repository.grants.length === 0 && <p className="text-sm text-muted-foreground">{t.noGrants}</p>}
            {repository.grants.map(grant => <div key={grant.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span>{targets.find(target => target.targetId === String(grant.targetId))?.name ?? grant.targetId}</span>
              <Badge variant="outline">{stateLabels[grant.state] ?? grant.state}</Badge>
              {canWrite && grant.state !== "revoked" && <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => {
                await api("/" + repository.id + "/grants/" + grant.id, "DELETE"); await openRepository(repository.id, false);
              })}>{grant.state === "revoke-pending" ? t.retryRevoke : t.revoke}</Button>}
            </div>)}
            {canWrite && targets.length > 0 && <form className="flex flex-wrap gap-2" onSubmit={event => {
              event.preventDefault(); const targetId = String(new FormData(event.currentTarget).get("targetId") ?? "");
              void run(async () => { await api("/" + repository.id + "/grants", "POST", { targetId }); await openRepository(repository.id, false); });
            }}><Select name="targetId" required>
              <SelectTrigger className="w-full max-w-60" aria-label={t.deploymentTarget}><SelectValue placeholder={t.selectTarget} /></SelectTrigger>
              <SelectContent>{targets.map(target => <SelectItem key={target.targetId} value={target.targetId}>{target.name}</SelectItem>)}</SelectContent>
            </Select><Button disabled={busy} size="sm">{t.grant}</Button></form>}
          </div>
          <div className="space-y-2 border-t pt-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">{t.releaseReferences}</h2>
              {canWrite && repository.releaseEligible &&
                <Button asChild size="sm" variant="outline"><Link href={repositoryRegistrationHref(repository.id)}>{t.registerApp}</Link></Button>}
            </div>
            {!repository.applications.length && <p className="text-muted-foreground">{t.noReferences}</p>}
            {repository.applications.map(app => <Link key={app.appId} className="block text-primary hover:underline" href={applicationDeploymentHref(app.appId)}>{app.name}</Link>)}
          </div>
          {canWrite && <div className="space-y-2 border-t pt-3">
            {!confirmUnbind ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmUnbind(true)}>{t.unbind}</Button> :
              <div className="space-y-2 text-sm"><p>{t.unbindDescription}</p>
                <div className="flex gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirmUnbind(false)}>{t.cancel}</Button>
                  <Button size="sm" disabled={busy} onClick={() => void run(async () => {
                    await api("/" + repository.id, "DELETE"); setRepository(null); await reload();
                  })}>{t.confirmUnbind}</Button></div></div>}
          </div>}
        </CardContent></Card>}
    </div>
  </div>;
}
