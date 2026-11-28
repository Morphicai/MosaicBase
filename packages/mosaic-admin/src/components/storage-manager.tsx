"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, HardDrive, Loader2, MoreHorizontal, Plus, RefreshCw, XCircle } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonRegion, SkeletonRows } from "@/components/ui/skeleton";
import { WorkspacePageHeading } from "@/components/workspace-presentation";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import zh from "@/lib/messages/zh-CN.json";
import en from "@/lib/messages/en-US.json";
import {
  storageProviders,
  storagePurposes,
  type StorageConnection,
  type StorageLocator,
  type StorageOperationPage,
  type StorageProvider,
  type StoragePurpose,
  type StorageSnapshot,
  type StorageState,
} from "@/lib/storage-contract";

type Failure = { code: string; status?: number; operationId?: string };
class RequestFailure extends Error {
  constructor(public detail: Failure) {
    super(detail.code);
  }
}
type Editor = {
  storageId?: string;
  key: string;
  name: string;
  provider: StorageProvider;
  locator: StorageLocator;
  forcePathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  selectedRevision: string;
  makeDefault: boolean;
};
type Policy = { expectedConfigRevision: number; defaultStorageId: string; rules: Record<StoragePurpose, string> };
type Lifecycle = { storageId: string; action: "draining" | "disabled" | "enabled" | "delete"; confirmed: boolean };
const policyFrom = (snapshot: StorageSnapshot): Policy => ({
  expectedConfigRevision: snapshot.configRevision,
  defaultStorageId: snapshot.defaultStorageId || "none",
  rules: Object.fromEntries(storagePurposes.map((purpose) => [purpose, snapshot.rules[purpose] || "inherit"])) as Record<
    StoragePurpose,
    string
  >,
});
const regions: Partial<Record<StorageProvider, string>> = {
  rustfs: "us-east-1",
  r2: "auto",
  s3: "us-east-1",
  tos: "cn-beijing",
  aliyun: "oss-cn-hangzhou",
};
const blankEditor = (root: string): Editor => ({
  key: "",
  name: "",
  provider: "local",
  locator: { rootId: root, prefix: "" },
  forcePathStyle: true,
  accessKeyId: "",
  secretAccessKey: "",
  sessionToken: "",
  selectedRevision: "",
  makeDefault: false,
});
function existingEditor(connection: StorageConnection): Editor {
  const selected = connection.revisions.find((revision) => revision.revisionId === connection.activeRevisionId) || connection.revisions[0];
  return {
    ...blankEditor(connection.locator.rootId || "default"),
    storageId: connection.storageId,
    key: connection.key,
    name: connection.name,
    provider: connection.provider,
    locator: { ...connection.locator },
    forcePathStyle: selected?.runtimeOptions.forcePathStyle ?? ["rustfs", "r2", "supabase"].includes(connection.provider),
    selectedRevision: selected?.revisionId || "",
  };
}

export function StorageManager({
  initial,
  canWrite,
  locale,
}: {
  initial: { snapshot: StorageSnapshot; operations: StorageOperationPage };
  canWrite: boolean;
  locale: string;
}) {
  const t = (locale === "zh-CN" ? zh : en).storageUi,
    router = useRouter();
  const [snapshot, setSnapshot] = useState(initial.snapshot),
    [operations, setOperations] = useState(initial.operations);
  const [policy, setPolicy] = useState(() => policyFrom(initial.snapshot));
  const [editor, setEditor] = useState<Editor | null>(null),
    [lifecycle, setLifecycle] = useState<Lifecycle | null>(null);
  const [editorTab, setEditorTab] = useState("configuration");
  const [tokenOpen, setTokenOpen] = useState(false);
  const errorRef = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const [busy, setBusy] = useState(false),
    [testing, setTesting] = useState(false),
    [error, setError] = useState<Failure | null>(null);
  const [notice, setNotice] = useState<
    "created" | "candidateSaved" | "testPassed" | "applied" | "policySaved" | "stateSaved" | "deleted" | "renamed" | "retryDone" | ""
  >("");
  const [operationFilter, setOperationFilter] = useState({ storageId: "all", status: "unfinished" });
  const [refreshing, setRefreshing] = useState(false);
  const [loadingOperations, setLoadingOperations] = useState(false);
  useEffect(() => {
    if (error) {
      errorRef.current?.focus();
      errorRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [error]);
  const busyRef = useRef(false),
    policyDirty = useRef(false);
  const selectedConnection = editor?.storageId
    ? snapshot.connections.find((connection) => connection.storageId === editor.storageId)
    : undefined;
  const selectedRevision = selectedConnection?.revisions.find((revision) => revision.revisionId === editor?.selectedRevision);
  const changingConnection = snapshot.connections.find((connection) => connection.storageId === lifecycle?.storageId);
  const locations = snapshot.connections.map((connection) => ({
    value: connection.storageId,
    label: connection.name + (connection.state === "enabled" ? "" : ` · ${t.states[connection.state]}`),
    disabled: connection.state !== "enabled",
  }));
  const date = (value: number | null) =>
    value
      ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) + " UTC"
      : t.notChecked;
  const message = error ? (t.errors as Record<string, string>)[error.code] || t.failed : "";
  const format = (value: string, fields: Record<string, unknown>) => value.replace(/\{([a-z]+)\}/g, (_, key) => String(fields[key] ?? ""));

  async function request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetch("/api/storage/" + path, {
        method,
        cache: "no-store",
        signal: AbortSignal.timeout(path.endsWith("/test") ? 95000 : 20000),
        ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
      });
    } catch {
      throw new RequestFailure({ code: "NETWORK_UNAVAILABLE" });
    }
    const value = await response.json().catch(() => null);
    if (!response.ok)
      throw new RequestFailure({
        code: value?.failureCode || (response.status === 403 ? "FORBIDDEN" : "NETWORK_UNAVAILABLE"),
        status: response.status,
        operationId: value?.operationId,
      });
    return value as T;
  }
  async function loadSnapshot(rebase = false) {
    const next = await request<StorageSnapshot>("configuration");
    if (
      lifecycle &&
      snapshot.connections.find((connection) => connection.storageId === lifecycle.storageId)?.affectedFiles !==
        next.connections.find((connection) => connection.storageId === lifecycle.storageId)?.affectedFiles
    )
      setLifecycle((previous) => (previous ? { ...previous, confirmed: false } : null));
    setSnapshot(next);
    if (!policyDirty.current) setPolicy(policyFrom(next));
    else if (rebase) setPolicy((previous) => ({ ...previous, expectedConfigRevision: next.configRevision }));
    return next;
  }
  async function loadOperations(page = operations.page, filter = operationFilter) {
    const query = new URLSearchParams({ page: String(page), pageSize: "20", status: filter.status });
    if (filter.storageId !== "all") query.set("storageId", filter.storageId);
    setLoadingOperations(true);
    try { setOperations(await request<StorageOperationPage>("operations?" + query)); }
    finally { setLoadingOperations(false); }
  }
  async function run(work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    setNotice("");
    try {
      await work();
    } catch (failure) {
      const detail = failure instanceof RequestFailure ? failure.detail : { code: "NETWORK_UNAVAILABLE" };
      setError(detail);
      if (detail.status === 401) {
        router.replace("/login");
        router.refresh();
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
      setTesting(false);
    }
  }
  const refresh = () =>
    run(async () => {
      setRefreshing(true);
      try { await Promise.all([loadSnapshot(true), loadOperations()]); }
      finally { setRefreshing(false); }
    });
  function updatePolicy(value: Partial<Policy>) {
    policyDirty.current = true;
    setPolicy((previous) => ({ ...previous, ...value }));
  }
  async function savePolicy(stop = false) {
    const rules = stop
      ? {}
      : Object.fromEntries(
          storagePurposes.flatMap((purpose) => (policy.rules[purpose] !== "inherit" ? [[purpose, policy.rules[purpose]]] : [])),
        );
    const next = await request<StorageSnapshot>("configuration/commit", "POST", {
      expectedConfigRevision: policy.expectedConfigRevision,
      defaultStorageId: stop || policy.defaultStorageId === "none" ? null : policy.defaultStorageId,
      rules,
      changes: [],
    });
    policyDirty.current = false;
    setSnapshot(next);
    setPolicy(policyFrom(next));
    setNotice("policySaved");
  }
  function credentialPayload(value: Editor) {
    return {
      ...(value.provider === "local" || value.provider === "aliyun" ? {} : { runtimeOptions: { forcePathStyle: value.forcePathStyle } }),
      ...(value.accessKeyId || value.secretAccessKey || value.sessionToken
        ? {
            credentials: {
              accessKeyId: value.accessKeyId,
              secretAccessKey: value.secretAccessKey,
              ...(value.sessionToken ? { sessionToken: value.sessionToken } : {}),
            },
          }
        : {}),
    };
  }
  async function saveEditor() {
    if (!editor) return;
    const credentials = credentialPayload(editor);
    let result: { storageId?: string; revisionId: string };
    if (selectedConnection)
      result = await request(`connections/${selectedConnection.storageId}/revisions`, "POST", {
        expectedRowRevision: selectedConnection.rowRevision,
        ...credentials,
      });
    else {
      const locator =
        editor.provider === "local"
          ? { rootId: editor.locator.rootId, prefix: editor.locator.prefix.trim() }
          : Object.fromEntries(
              Object.entries(editor.locator).filter(([key, value]) => key !== "rootId" && value !== "" && value !== undefined),
            );
      result = await request("connections", "POST", {
        key: editor.key,
        name: editor.name.trim(),
        provider: editor.provider,
        locator: { ...locator, prefix: editor.locator.prefix.trim() },
        expectedConfigRevision: snapshot.configRevision,
        ...credentials,
      });
    }
    setEditor((previous) =>
      previous
        ? {
            ...previous,
            storageId: result.storageId || previous.storageId,
            selectedRevision: result.revisionId,
            accessKeyId: "",
            secretAccessKey: "",
            sessionToken: "",
          }
        : null,
    );
    await loadSnapshot();
    setTokenOpen(false);
    setEditorTab("activation");
    setNotice(selectedConnection ? "candidateSaved" : "created");
  }
  async function testRevision() {
    if (!selectedConnection || !editor?.selectedRevision) return;
    setTesting(true);
    const result = await request<{ passed: boolean; cleanupPending: boolean; operationId: string }>(
      `connections/${selectedConnection.storageId}/revisions/${editor.selectedRevision}/test`,
      "POST",
      {},
    );
    await Promise.all([loadSnapshot(), loadOperations(1)]);
    if (result.passed) setNotice("testPassed");
    else setError({ code: "TEST_FAILED", operationId: result.operationId });
  }
  async function commitConnection(
    connection: StorageConnection,
    state: StorageState,
    revisionId?: string,
    name?: string,
    makeDefault = false,
    confirmAffectedFiles?: number,
  ) {
    const stopping = state === "disabled" || state === "draining";
    const rules = stopping
      ? Object.fromEntries(Object.entries(snapshot.rules).filter(([, target]) => target !== connection.storageId))
      : snapshot.rules;
    const defaultStorageId = makeDefault
      ? connection.storageId
      : stopping && snapshot.defaultStorageId === connection.storageId
      ? null
      : snapshot.defaultStorageId;
    const result = await request<StorageSnapshot>("configuration/commit", "POST", {
      expectedConfigRevision: snapshot.configRevision,
      defaultStorageId,
      rules,
      changes: [
        {
          storageId: connection.storageId,
          expectedRowRevision: connection.rowRevision,
          state,
          ...(revisionId ? { revisionId } : {}),
          ...(name ? { name } : {}),
          ...(confirmAffectedFiles === undefined ? {} : { confirmAffectedFiles }),
        },
      ],
    });
    setSnapshot(result);
    if (!policyDirty.current) setPolicy(policyFrom(result));
  }
  async function applyRevision() {
    if (!selectedConnection || !editor?.selectedRevision) return;
    await commitConnection(selectedConnection, "enabled", editor.selectedRevision, undefined, editor.makeDefault);
    setNotice("applied");
  }
  async function changeState() {
    if (!changingConnection || !lifecycle) return;
    if (lifecycle.action === "delete") {
      await request(`connections/${changingConnection.storageId}`, "DELETE", { expectedConfigRevision: snapshot.configRevision });
      await loadSnapshot();
      setNotice("deleted");
    } else {
      await commitConnection(
        changingConnection,
        lifecycle.action,
        undefined,
        undefined,
        false,
        lifecycle.action === "disabled" ? changingConnection.affectedFiles : undefined,
      );
      setNotice("stateSaved");
    }
    setLifecycle(null);
    await loadOperations();
  }
  function showEditor(connection?: StorageConnection, trigger?: HTMLButtonElement) {
    returnFocus.current = trigger || null;
    setError(null);
    setNotice("");
    setTokenOpen(false);
    setEditorTab(connection ? "activation" : "configuration");
    setEditor(connection ? existingEditor(connection) : blankEditor(snapshot.localRootIds[0] || "default"));
  }
  const failurePanel = error ? (
    <Alert variant="destructive" role="alert" tabIndex={-1} ref={errorRef}>
      <AlertDescription className="space-y-2 break-words">
        <p>{message}</p>
        {error.operationId && <p className="font-mono text-xs">{error.operationId}</p>}
        {["STORAGE_CONFIG_CONFLICT", "STORAGE_IMPACT_CONFIRMATION_REQUIRED"].includes(error.code) && (
          <>
            <p>{t.conflictHint}</p>
          </>
        )}
        <Button size="sm" variant="outline" disabled={busy} onClick={refresh}>
          {t.refreshKeepDraft}
        </Button>
      </AlertDescription>
    </Alert>
  ) : null;
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  const choices = (
    label: string,
    value: string,
    onChange: (next: string) => void,
    entries: { value: string; label: string; disabled?: boolean }[],
    disabled = false,
  ) => (
    <Select value={value} onValueChange={onChange} disabled={disabled || busy}>
      <SelectTrigger className="w-full min-w-0" aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {entries.map((entry) => (
          <SelectItem key={entry.value} value={entry.value} disabled={entry.disabled}>
            {entry.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  return (
    <div className="min-w-0 space-y-6" aria-busy={busy}>
      <WorkspacePageHeading title={t.title} description={t.description} actions={
        <>
          <Button data-storage-refresh variant="outline" onClick={refresh} disabled={busy}>
            <RefreshCw className="size-4" />
            {t.refresh}
          </Button>
          <Button onClick={(event) => showEditor(undefined, event.currentTarget)} disabled={!canWrite || busy}>
            <Plus className="size-4" />
            {t.newConnection}
          </Button>
        </>
      } />
      {!canWrite && (
        <Alert>
          <AlertDescription>{t.readOnly}</AlertDescription>
        </Alert>
      )}
      {snapshot.status === "setup_required" && (
        <Alert>
          <AlertDescription>{t.mappingRequired}</AlertDescription>
        </Alert>
      )}
      {!editor && !lifecycle && failurePanel}
      {!editor && !refreshing && !loadingOperations && (busy || notice) && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          {busy && <Loader2 className="size-4 animate-spin" />}
          {busy ? (testing ? t.testing : t.working) : t[notice as Exclude<typeof notice, "">]}
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>{t.connections}</CardTitle>
          <CardDescription>
            {t.currentDefault}:{" "}
            {snapshot.connections.find((connection) => connection.storageId === snapshot.defaultStorageId)?.name || t.noDefault}
          </CardDescription>
        </CardHeader>
        <CardContent className="min-w-0">
          {refreshing ? <SkeletonRegion label={t.working}><SkeletonRows /></SkeletonRegion>
            : snapshot.connections.length === 0 ? <EmptyState icon={<HardDrive />} title={t.noConnections} /> : (
          <div className="overflow-hidden rounded-md border">
            <Table scrollLabel={t.connections} aria-label={t.connections} className="min-w-[760px]">
              <TableHeader>
                <TableRow>
                  {[t.name, t.provider, t.state, t.health, t.files, t.actions].map((label, index) => (
                    <TableHead key={index} className="px-4">
                      {label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {snapshot.connections.map((connection) => {
                    const referenced =
                      snapshot.defaultStorageId === connection.storageId || Object.values(snapshot.rules).includes(connection.storageId);
                    const blocked =
                      connection.affectedFiles > 0 || connection.pendingOperations > 0 || connection.retainedUploads > 0 || referenced;
                    return (
                      <TableRow key={connection.storageId}>
                        <TableCell className="max-w-56 px-4">
                          <p className="break-words font-medium">{connection.name}</p>
                          <p className="mt-1 truncate text-xs text-muted-foreground">{connection.key}</p>
                        </TableCell>
                        <TableCell className="px-4">{t.providers[connection.provider]}</TableCell>
                        <TableCell className="px-4">
                          <Badge variant={connection.state === "enabled" ? "secondary" : "outline"}>{t.states[connection.state]}</Badge>
                        </TableCell>
                        <TableCell className="px-4">
                          <span className="flex items-center gap-1.5 text-xs">
                            {connection.health === "healthy" ? (
                              <CheckCircle2 className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                            ) : (
                              <XCircle className="size-3.5 text-muted-foreground" />
                            )}
                            {connection.health === "healthy" ? t.healthy : connection.health === "unhealthy" ? t.unhealthy : t.notChecked}
                          </span>
                          <p className="mt-1 text-xs text-muted-foreground">{date(connection.healthCheckedAt)}</p>
                        </TableCell>
                        <TableCell className="px-4 tabular-nums">{number(connection.affectedFiles)}</TableCell>
                        <TableCell className="px-4">
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={(event) => showEditor(connection, event.currentTarget)}
                            >
                              {t.manage}
                            </Button>
                            {canWrite && (
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <Button
                                    size="icon"
                                    variant="ghost"
                                    className="size-8"
                                    disabled={busy}
                                    onClick={(event) => {
                                      returnFocus.current = event.currentTarget;
                                    }}
                                    aria-label={format(t.connectionActions, { name: connection.name })}
                                  >
                                    <MoreHorizontal className="size-4" />
                                  </Button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end">
                                  <DropdownMenuItem
                                    disabled={busy || connection.state !== "enabled"}
                                    onSelect={() => {
                                      setError(null);
                                      setLifecycle({ storageId: connection.storageId, action: "draining", confirmed: false });
                                    }}
                                  >
                                    {t.stopUploads}
                                  </DropdownMenuItem>
                                  <DropdownMenuItem
                                    disabled={busy || ["disabled", "draft"].includes(connection.state)}
                                    onSelect={() => {
                                      setError(null);
                                      setLifecycle({ storageId: connection.storageId, action: "disabled", confirmed: false });
                                    }}
                                  >
                                    {t.disable}
                                  </DropdownMenuItem>
                                  {["disabled", "draining"].includes(connection.state) && (
                                    <DropdownMenuItem
                                      disabled={busy || !connection.activeRevisionId}
                                      onSelect={() =>
                                        run(async () => {
                                          await commitConnection(connection, "enabled");
                                          setNotice("stateSaved");
                                          await loadOperations();
                                        })
                                      }
                                    >
                                      {t.restore}
                                    </DropdownMenuItem>
                                  )}
                                  <DropdownMenuItem
                                    className="text-destructive"
                                    disabled={busy || blocked}
                                    title={blocked ? t.deleteBlocked : undefined}
                                    onSelect={() => {
                                      setError(null);
                                      setLifecycle({ storageId: connection.storageId, action: "delete", confirmed: false });
                                    }}
                                  >
                                    {t.deleteConnection}
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
              </TableBody>
            </Table>
          </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.policy}</CardTitle>
          <CardDescription>{t.policyDescription}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-5"
            onSubmit={(event) => {
              event.preventDefault();
              void run(() => savePolicy());
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-2">
                <Label>{t.defaultLocation}</Label>
                {choices(
                  t.defaultLocation,
                  policy.defaultStorageId,
                  (value) => updatePolicy({ defaultStorageId: value }),
                  [{ value: "none", label: t.none }, ...locations],
                  !canWrite,
                )}
              </div>
              {storagePurposes.map((purpose) => (
                <div key={purpose} className="space-y-2">
                  <Label>{t.purposes[purpose]}</Label>
                  {choices(
                    t.purposes[purpose],
                    policy.rules[purpose],
                    (value) => updatePolicy({ rules: { ...policy.rules, [purpose]: value } }),
                    [{ value: "inherit", label: t.inherit }, ...locations],
                    !canWrite,
                  )}
                </div>
              ))}
            </div>
            <p className="text-sm text-muted-foreground">{t.noDefaultHint}</p>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={!canWrite || busy}>
                {t.savePolicy}
              </Button>
              <Button type="button" variant="outline" disabled={!canWrite || busy} onClick={() => run(() => savePolicy(true))}>
                {t.stopAll}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card id="storage-operations">
        <CardHeader>
          <CardTitle>{t.operations}</CardTitle>
          <CardDescription>{t.operationsDescription}</CardDescription>
        </CardHeader>
        <CardContent className="min-w-0 space-y-4">
          <div className="grid max-w-xl gap-3 sm:grid-cols-2">
            {choices(
              t.allConnections,
              operationFilter.storageId,
              (value) => {
                const next = { ...operationFilter, storageId: value };
                setOperationFilter(next);
                void run(() => loadOperations(1, next));
              },
              [
                { value: "all", label: t.allConnections },
                ...snapshot.connections.map((connection) => ({ value: connection.storageId, label: connection.name })),
              ],
            )}
            {choices(
              t.statusFilter,
              operationFilter.status,
              (value) => {
                const next = { ...operationFilter, status: value };
                setOperationFilter(next);
                void run(() => loadOperations(1, next));
              },
              [
                { value: "unfinished", label: t.unfinished },
                { value: "all", label: t.allStatuses },
                ...Object.entries(t.operationStates).map(([value, label]) => ({ value, label })),
              ],
            )}
          </div>
          {loadingOperations ? <SkeletonRegion label={t.working}><SkeletonRows /></SkeletonRegion>
            : operations.items.length === 0 ? <EmptyState icon={<HardDrive />} title={t.emptyOperations} /> : (
          <div className="overflow-hidden rounded-md border">
            <Table scrollLabel={t.operations} className="min-w-[720px]" aria-label={t.operations}>
              <TableHeader>
                <TableRow>
                  {[t.operation, t.state, t.objects, t.attempts, t.createdAt, t.actions].map((label, index) => (
                    <TableHead key={index} className="px-4">
                      {label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {operations.items.map((operation) => (
                    <TableRow key={operation.operationId}>
                      <TableCell className="px-4">
                        <p className="font-medium">{t.operationKinds[operation.kind]}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {snapshot.connections.find((connection) => connection.storageId === operation.storageId)?.name || "—"}
                        </p>
                        <p className="mt-1 font-mono text-xs text-muted-foreground" title={operation.operationId}>
                          {operation.operationId.slice(0, 8)}
                        </p>
                      </TableCell>
                      <TableCell className="max-w-72 px-4">
                        <Badge variant={operation.status === "attention" ? "destructive" : "outline"}>
                          {operation.paused ? t.paused : operation.leased ? t.leased : t.operationStates[operation.status]}
                        </Badge>
                        {operation.errorCode && (
                          <p className="mt-2 text-xs leading-5 text-muted-foreground">
                            {(t.errors as Record<string, string>)[operation.errorCode] || t.failed}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="px-4 tabular-nums">{operation.objectCount}</TableCell>
                      <TableCell className="px-4 tabular-nums">{operation.attempts}</TableCell>
                      <TableCell className="px-4 text-xs text-muted-foreground">{date(operation.createdAt)}</TableCell>
                      <TableCell className="px-4">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={!canWrite || busy || operation.status === "complete" || operation.leased || operation.paused}
                          onClick={() =>
                            run(async () => {
                              await request(`operations/${operation.operationId}/retry`, "POST", {});
                              await Promise.all([loadSnapshot(), loadOperations()]);
                              setNotice("retryDone");
                            })
                          }
                        >
                          {t.retry}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
          </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-muted-foreground">
            <span>{format(t.page, { page: operations.page, pages: operations.totalPages, count: operations.total })}</span>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={busy || operations.page <= 1}
                onClick={() => run(() => loadOperations(operations.page - 1))}
              >
                {t.previous}
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || operations.page >= operations.totalPages}
                onClick={() => run(() => loadOperations(operations.page + 1))}
              >
                {t.next}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={!!editor}
        onOpenChange={(open) => {
          if (!busy && !open) {
            setEditor(null);
            setError(null);
          }
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (returnFocus.current?.isConnected) returnFocus.current.focus();
            else document.querySelector<HTMLButtonElement>("[data-storage-refresh]")?.focus();
          }}
          aria-busy={busy}
          closeDisabled={busy}
          className="grid max-h-[88dvh] w-[min(94vw,46rem)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden"
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault();
          }}
          onPointerDownOutside={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>{selectedConnection ? t.manage : t.newConnection}</DialogTitle>
            <DialogDescription>{selectedConnection ? t.immutable : t.description}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
            {failurePanel}
            {(busy || notice) && (
              <p role="status" className="text-sm text-muted-foreground">
                {busy ? (testing ? t.testing : t.working) : t[notice as Exclude<typeof notice, "">]}
              </p>
            )}
            {editor && (
              <Tabs value={selectedConnection ? editorTab : "configuration"} onValueChange={setEditorTab}>
                {selectedConnection && (
                  <TabsList aria-label={t.manage}>
                    <TabsTrigger value="configuration" disabled={busy}>
                      {t.configure}
                    </TabsTrigger>
                    <TabsTrigger value="activation" disabled={busy}>
                      {t.activate}
                    </TabsTrigger>
                  </TabsList>
                )}
                <TabsContent value="configuration" className="space-y-5 mt-0 data-[state=active]:pt-1">
                  {selectedConnection && (
                    <form
                      className="flex items-end gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void run(async () => {
                          await commitConnection(selectedConnection, selectedConnection.state, undefined, editor.name.trim());
                          setNotice("renamed");
                        });
                      }}
                    >
                      <div className="min-w-0 flex-1 space-y-2">
                        <Label htmlFor="storage-display-name">{t.name}</Label>
                        <Input
                          id="storage-display-name"
                          required
                          maxLength={100}
                          value={editor.name}
                          disabled={!canWrite || busy}
                          onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                        />
                      </div>
                      <Button type="submit" variant="outline" disabled={!canWrite || busy}>
                        {t.rename}
                      </Button>
                    </form>
                  )}
                  <form
                    id="storage-editor-form"
                    className="space-y-5"
                    autoComplete="off"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void run(saveEditor);
                    }}
                  >
                    {!selectedConnection && (
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                          <Label htmlFor="storage-name">{t.name}</Label>
                          <Input
                            id="storage-name"
                            required
                            maxLength={100}
                            value={editor.name}
                            disabled={busy}
                            onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                          />
                        </div>
                        <div className="space-y-2">
                          <Label htmlFor="storage-key">{t.key}</Label>
                          <Input
                            id="storage-key"
                            required
                            maxLength={64}
                            pattern={"[a-z][a-z0-9\\-]{0,63}"}
                            value={editor.key}
                            disabled={busy}
                            aria-describedby="storage-key-hint"
                            onChange={(event) => setEditor({ ...editor, key: event.target.value })}
                          />
                          <p id="storage-key-hint" className="text-xs text-muted-foreground">
                            {t.keyHint}
                          </p>
                        </div>
                      </div>
                    )}
                    <div className="space-y-2">
                      <Label>{t.provider}</Label>
                      {choices(
                        t.provider,
                        editor.provider,
                        (value) => {
                          const provider = value as StorageProvider;
                          setEditor({
                            ...editor,
                            provider,
                            locator:
                              provider === "local"
                                ? { rootId: snapshot.localRootIds[0] || "default", prefix: editor.locator.prefix }
                                : {
                                    prefix: editor.locator.prefix,
                                    region: regions[provider] || "",
                                    endpoint: "",
                                    bucket: "",
                                    thumbnailBucket: "",
                                  },
                            forcePathStyle: ["rustfs", "r2", "supabase"].includes(provider),
                            accessKeyId: "",
                            secretAccessKey: "",
                            sessionToken: "",
                          });
                        },
                        storageProviders.map((provider) => ({ value: provider, label: t.providers[provider] })),
                        !!selectedConnection || !canWrite,
                      )}
                    </div>
                    <fieldset disabled={!!selectedConnection || !canWrite || busy} className="grid gap-4 sm:grid-cols-2">
                      {editor.provider === "local" ? (
                        <div className="space-y-2">
                          <Label>{t.root}</Label>
                          {choices(
                            t.root,
                            editor.locator.rootId || "default",
                            (value) => setEditor({ ...editor, locator: { ...editor.locator, rootId: value } }),
                            snapshot.localRootIds.map((root) => ({ value: root, label: root })),
                            !!selectedConnection || !canWrite,
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="space-y-2 sm:col-span-2">
                            <Label htmlFor="storage-endpoint">{t.endpoint}</Label>
                            <Input
                              id="storage-endpoint"
                              type="url"
                              maxLength={500}
                              required={!["s3", "aliyun"].includes(editor.provider)}
                              value={editor.locator.endpoint || ""}
                              placeholder={editor.provider === "rustfs" ? "http://rustfs:9000" : "https://…"}
                              onChange={(event) => setEditor({ ...editor, locator: { ...editor.locator, endpoint: event.target.value } })}
                            />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="storage-region">{t.region}</Label>
                            <Input
                              id="storage-region"
                              required
                              maxLength={128}
                              value={editor.locator.region || ""}
                              readOnly={editor.provider === "r2"}
                              onChange={(event) => setEditor({ ...editor, locator: { ...editor.locator, region: event.target.value } })}
                            />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="storage-bucket">{t.bucket}</Label>
                            <Input
                              id="storage-bucket"
                              required
                              maxLength={128}
                              value={editor.locator.bucket || ""}
                              onChange={(event) => setEditor({ ...editor, locator: { ...editor.locator, bucket: event.target.value } })}
                            />
                          </div>
                          <div className="space-y-2">
                            <Label htmlFor="storage-thumbnail-bucket">{t.thumbnailBucket}</Label>
                            <Input
                              id="storage-thumbnail-bucket"
                              maxLength={128}
                              value={editor.locator.thumbnailBucket || ""}
                              onChange={(event) =>
                                setEditor({ ...editor, locator: { ...editor.locator, thumbnailBucket: event.target.value } })
                              }
                            />
                            <p className="text-xs leading-5 text-muted-foreground">{t.thumbnailHint}</p>
                          </div>
                        </>
                      )}
                      <div className={"space-y-2 " + (editor.provider === "local" ? "sm:col-span-2" : "")}>
                        <Label htmlFor="storage-prefix">{t.prefix}</Label>
                        <Input
                          id="storage-prefix"
                          maxLength={200}
                          value={editor.locator.prefix}
                          onChange={(event) => setEditor({ ...editor, locator: { ...editor.locator, prefix: event.target.value } })}
                        />
                        <p className="text-xs leading-5 text-muted-foreground">{t.prefixHint}</p>
                      </div>
                    </fieldset>
                    {!["local", "aliyun"].includes(editor.provider) && (
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={editor.forcePathStyle}
                          disabled={!canWrite || busy || editor.provider === "supabase"}
                          onCheckedChange={(checked) => setEditor({ ...editor, forcePathStyle: checked === true })}
                        />
                        {t.forcePathStyle}
                      </label>
                    )}
                    {editor.provider !== "local" &&
                      (canWrite ? (
                        <fieldset disabled={busy} className="rounded-md border p-4">
                          <legend className="px-1 text-sm font-medium">{t.credentials}</legend>
                          <p className="mb-3 text-xs leading-5 text-muted-foreground">
                            {selectedConnection?.activeRevisionId ? t.credentialHint : t.credentialRequired}
                          </p>
                          <div className="grid gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                              <Label htmlFor="storage-access-id">{t.accessKeyId}</Label>
                              <Input
                                id="storage-access-id"
                                type="password"
                                autoComplete="new-password"
                                required={!selectedConnection?.activeRevisionId}
                                maxLength={4096}
                                value={editor.accessKeyId}
                                onChange={(event) => setEditor({ ...editor, accessKeyId: event.target.value })}
                              />
                            </div>
                            <div className="space-y-2">
                              <Label htmlFor="storage-secret-key">{t.secretAccessKey}</Label>
                              <Input
                                id="storage-secret-key"
                                type="password"
                                autoComplete="new-password"
                                required={!selectedConnection?.activeRevisionId}
                                maxLength={4096}
                                value={editor.secretAccessKey}
                                onChange={(event) => setEditor({ ...editor, secretAccessKey: event.target.value })}
                              />
                            </div>
                            {editor.provider !== "aliyun" && (
                              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                                <Checkbox
                                  checked={tokenOpen}
                                  onCheckedChange={(checked) => {
                                    setTokenOpen(checked === true);
                                    if (!checked) setEditor({ ...editor, sessionToken: "" });
                                  }}
                                />
                                {t.sessionToken}
                              </label>
                            )}
                            {editor.provider !== "aliyun" && tokenOpen && (
                              <div className="space-y-2 sm:col-span-2">
                                <Label htmlFor="storage-session-token">{t.sessionToken}</Label>
                                <Input
                                  id="storage-session-token"
                                  type="password"
                                  autoComplete="new-password"
                                  maxLength={8192}
                                  value={editor.sessionToken}
                                  onChange={(event) => setEditor({ ...editor, sessionToken: event.target.value })}
                                />
                              </div>
                            )}
                          </div>
                        </fieldset>
                      ) : (
                        <p className="text-sm text-muted-foreground">
                          {selectedRevision?.credentialsConfigured ? t.credentialsConfigured : t.noCredentials}
                        </p>
                      ))}
                  </form>
                </TabsContent>
                <TabsContent value="activation" className="mt-0">
                  {selectedConnection && (
                    <div className="space-y-4 border-t pt-5">
                      <div className="space-y-2">
                        <Label>{t.selectRevision}</Label>
                        {choices(
                          t.selectRevision,
                          editor.selectedRevision,
                          (value) => setEditor({ ...editor, selectedRevision: value }),
                          selectedConnection.revisions.map((revision) => ({
                            value: revision.revisionId,
                            label: `${revision.revisionId.slice(0, 8)} · ${t.validation[revision.validation]}${
                              revision.revisionId === selectedConnection.activeRevisionId ? ` · ${t.activeRevision}` : ""
                            }`,
                          })),
                        )}
                      </div>
                      {selectedRevision && (
                        <p className="text-xs text-muted-foreground">
                          {date(selectedRevision.validatedAt)} ·{" "}
                          {selectedRevision.credentialsConfigured ? t.credentialsConfigured : t.noCredentials}
                        </p>
                      )}
                      <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={editor.makeDefault}
                          disabled={!canWrite || busy}
                          onCheckedChange={(checked) => setEditor({ ...editor, makeDefault: checked === true })}
                        />
                        {t.makeDefault}
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          disabled={!canWrite || busy || !editor.selectedRevision}
                          onClick={() => run(testRevision)}
                        >
                          {testing ? t.testing : t.testSelected}
                        </Button>
                        <Button
                          disabled={!canWrite || busy || selectedRevision?.validation !== "passed"}
                          onClick={() => run(applyRevision)}
                        >
                          {t.applySelected}
                        </Button>
                      </div>
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            )}
          </div>
          <DialogFooter className="border-t pt-4">
            <Button variant="outline" disabled={busy} onClick={() => setEditor(null)}>
              {selectedConnection ? t.close : t.cancel}
            </Button>
            {canWrite && (!selectedConnection || editorTab === "configuration") && (
              <Button type="submit" form="storage-editor-form" disabled={busy}>
                {selectedConnection ? t.saveCandidate : t.saveConnection}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={!!lifecycle}
        onOpenChange={(open) => {
          if (!busy && !open) {
            setLifecycle(null);
            setError(null);
          }
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (returnFocus.current?.isConnected) returnFocus.current.focus();
            else document.querySelector<HTMLButtonElement>("[data-storage-refresh]")?.focus();
          }}
          closeDisabled={busy}
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t.confirmTitle}</DialogTitle>
            <DialogDescription className="break-words">{changingConnection?.name}</DialogDescription>
          </DialogHeader>
          {failurePanel}
          <p className="text-sm leading-6 text-muted-foreground">
            {lifecycle?.action === "draining"
              ? t.drainDescription
              : lifecycle?.action === "disabled"
              ? format(t.disableDescription, { count: changingConnection?.affectedFiles || 0 })
              : t.removeDescription}
          </p>
          {lifecycle?.action === "disabled" && !!changingConnection?.affectedFiles && (
            <label className="flex items-start gap-2 text-sm">
              <Checkbox
                checked={lifecycle.confirmed}
                onCheckedChange={(checked) => setLifecycle({ ...lifecycle, confirmed: checked === true })}
                disabled={busy}
              />
              {format(t.impactConfirm, { count: changingConnection.affectedFiles })}
            </label>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setLifecycle(null)}>
              {t.cancel}
            </Button>
            <Button
              variant={lifecycle?.action === "draining" ? "default" : "destructive"}
              disabled={busy || (lifecycle?.action === "disabled" && !!changingConnection?.affectedFiles && !lifecycle.confirmed)}
              onClick={() => run(changeState)}
            >
              {t.confirm}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
