"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { deployRequest as request, DeployRequestFailure as RequestFailure } from "@/lib/deploy-workspace-client";
import { applicationDeploymentHref, applicationEnvironments, applicationServiceHref, applicationSource, applicationSourceLabel, approvalDomains, clearRegisterDraft, configuredAddress, deploymentHistoryHref, environmentAttention, environmentDeployments, isManualReleaseSource, managedRepositoryLabel, readRegisterDraft, resolveRegisterEntry, saveRegisterDraft, summarizeApplication, targetDeployments, targetHealthState, usableTarget } from "@/lib/delivery-workspace";
import { declarationLabel, type ApplicationDeclaration } from "@/lib/service-workspace-contract";
import { matches } from "@mosaic-base/permission";
import { History, Loader2, Package, Plus, RefreshCw, Rocket, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SkeletonRegion, SkeletonRows } from "@/components/ui/skeleton";
import { ManualSourcesDialog } from "@/components/manual-sources-dialog";
import { WorkspacePageHeading, WorkspaceSectionHeading } from "@/components/workspace-presentation";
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
  RepositoryPullAccess,
} from "@/lib/deploy-management";
import type { RepositoryItem } from "@/lib/repository-management";

type DeployRequest = {
  appId: string;
  envName: string;
  targetId: string;
  confirmVolumesRemoved?: boolean;
  manifestDigest: string;
  expectedCommitSha?: string;
  clientCommandId?: string;
};
type Editor =
  | { kind: "register" }
  | { kind: "manifest"; app: DeployAppItem }
  | { kind: "secret"; app: DeployAppItem; env?: string }
  | { kind: "overrides"; app: DeployAppItem; env?: string }
  | { kind: "deploy"; app: DeployAppItem; env?: string }
  | { kind: "remove-app"; app: DeployAppItem }
  | { kind: "display-name"; app: DeployAppItem }
  | { kind: "integration"; app: DeployAppItem }
  | { kind: "confirm-volumes"; app: DeployAppItem; pending: DeployRequest; volumes: string[] | null }
  | null;
type Preview = { ok: boolean; conflicts: string[]; errors: { field: string; message: string }[] };
type RepositoryPreview = { commitSha: string; manifestDigest?: string; manifest: Record<string, unknown>; manifestYaml?: string; domainConflicts: string[] };
const browserDraftStorage = () => window.sessionStorage;
type BranchPage = { items: { name: string; sha: string }[]; nextPage: number | null };
const unavailableRepositoryCodes = new Set([
  "MANAGED_REPOSITORY_NOT_FOUND", "MANAGED_REPOSITORY_ARCHIVED", "REPO_CONNECTION_DISABLED",
  "REPO_CONNECTION_NOT_FOUND", "REPO_NAMESPACE_NOT_ALLOWED", "REPO_EMPTY", "NOT_ACCESSIBLE",
]);

export function DeploymentsManager({
  initial, permissions, locale, selectedId, selectedEnv, selectedTarget, selectedAttempt, showHistory, declarations, portalLinks, registerRepository, registerMode, openRegister, manageSources, addSource, preferredSource,
}: {
  initial: { apps: DeployAppItem[]; deployments: DeploymentRow[]; targets: DeployTargetItem[]; codeSources: CodeSourceItem[] };
  selectedId?: string;
  selectedEnv?: string;
  selectedTarget?: string;
  selectedAttempt?: string;
  showHistory: boolean;
  registerRepository?: string;
  /** Opens registration directly in the manual Git or image mode. */
  registerMode?: "manual";
  /** Opens registration in repository mode, for example when returning from repository onboarding. */
  openRegister?: boolean;
  /** Opens the manual release source manager, optionally creating or focusing a source. */
  manageSources?: boolean;
  addSource?: boolean;
  preferredSource?: string;
  declarations: ApplicationDeclaration[] | null;
  portalLinks: Record<number, string[]>;
  permissions: string[];
  locale: string;
}) {
  const t = (locale === "zh-CN" ? zh : en).deployUi;
  const d = t.delivery;
  const router = useRouter();
  const [apps, setApps] = useState(initial.apps);
  const [deployments, setDeployments] = useState(initial.deployments);
  const [targets, setTargets] = useState(initial.targets);
  const [codeSources, setCodeSources] = useState(initial.codeSources);
  const [editor, setEditor] = useState<Editor>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorItems, setErrorItems] = useState<{ field: string; message: string }[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [sourceMode, setSourceMode] = useState<"repository" | "manual">("repository");
  const [repositories, setRepositories] = useState<RepositoryItem[] | null>(null);
  const [repoId, setRepoId] = useState("");
  const [branches, setBranches] = useState<string[] | null>(null);
  const [branch, setBranch] = useState("");
  const [repositoryDraft, setRepoPreview] = useState<(RepositoryPreview & { repositoryId: string; branch: string }) | null>(null);
  const [repoLoadError, setRepoLoadError] = useState<string | null>(null);
  const [branchLoadError, setBranchLoadError] = useState<string | null>(null);
  const [retryRepositories, setRetryRepositories] = useState(0);
  const [retryBranches, setRetryBranches] = useState(0);
  const unavailableRepositories = useRef(new Set<string>());
  const handledShortcut = useRef<string | undefined>(undefined);
  /**
   * The pending restore intent, kept as ONE pair: the branch is never applied to a repository other than
   * the one it was saved with. `branch` is consumed only after `repositoryId` has actually been selected.
   */
  const preferredSelection = useRef<{ repositoryId: string; branch?: string } | undefined>(undefined);
  /** Set once a restored repository + branch have both been confirmed in the dialog, to announce the restore. */
  const [restoredSelection, setRestoredSelection] = useState<{ repositoryId: string; branch: string } | null>(null);
  const [access, setAccess] = useState<{ key: string; value: RepositoryPullAccess | null }>();
  const [retryAccess, setRetryAccess] = useState(0);
  const [integration, setIntegration] = useState<IntegrationRow[] | null>(null);
  const [filterApp, setFilterApp] = useState("all");
  const [filterEnv, setFilterEnv] = useState("all");
  const [filterTarget, setFilterTarget] = useState("all");
  const [filterResult, setFilterResult] = useState("all");
  const [query, setQuery] = useState("");
  const [newApp, setNewApp] = useState<string>();
  const [sourcesDialog, setSourcesDialog] = useState<{ open: boolean; focus?: string; create?: boolean }>({ open: false });
  const handledEntry = useRef(false);
  const [precheck, setPrecheck] = useState<{ key: string; tip?: string; digest?: string; failed?: boolean }>();
  const [retryPrecheck, setRetryPrecheck] = useState(0);
  /** Set after REPO_PREVIEW_STALE so the dialog offers an explicit re-check instead of resubmitting the old SHA. */
  const [stalePreview, setStalePreview] = useState(false);
  /**
   * Monotonic generation of the preview request. Bumped SYNCHRONOUSLY when a stale result arrives (before React
   * re-runs the effect), so a pre-check that was already in flight cannot land after the stale gate and clear it.
   * Only a response from the CURRENT generation may set the preview; the explicit re-check is what starts a new one.
   */
  const precheckGeneration = useRef(0);
  const deploymentCommand = useRef<{ fingerprint: string; id: string } | undefined>(undefined);
  const [syncedTip, setSyncedTip] = useState<string | null>(null);
  /** The sync itself succeeded but the follow-up app list read failed; the confirmed digest is kept, only the row is stale. */
  const [syncedReadFailed, setSyncedReadFailed] = useState(false);
  /** The sync response and the follow-up app list disagreed on the digest (another session moved it): the deploy is stopped. */
  const [syncedDigestMismatch, setSyncedDigestMismatch] = useState(false);
  /** The synced declaration changed its domains / environments: the deploy is stopped until the new origin preview is confirmed. */
  const [syncedDeclarationChanged, setSyncedDeclarationChanged] = useState(false);
  /** A submit (sync / deploy / volume confirmation) was refused because the stored declaration moved: reload + re-check. */
  const [declarationConflict, setDeclarationConflict] = useState(false);
  const resolvedAttempt = selectedAttempt ? deployments.find(row => row.deploymentId === selectedAttempt) : undefined;
  const detailId = selectedId ?? resolvedAttempt?.appId ?? newApp;
  const detailEnv = selectedEnv ?? resolvedAttempt?.envName;
  const selectedApp = apps.find(app => app.appId === detailId);
  const historyView = showHistory || !!selectedAttempt && !selectedApp;
  useEffect(() => {
    setApps(initial.apps); setDeployments(initial.deployments); setTargets(initial.targets); setCodeSources(initial.codeSources);
  }, [initial]);
  useEffect(() => { if (selectedId) setNewApp(undefined); }, [selectedId]);
  const errorRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState({
    codeSourceId: "", manifestYaml: "",
    manifestText: "", envName: "prod", key: "", value: "", overridesText: "", targetId: "", displayName: "",
  });

  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  const hasPermission = (code: string) => permissions.some(held => matches(held, code));
  const canWrite = hasPermission("platform:deploy:write");
  const canApprove = hasPermission("platform:deploy:approve");
  const deploymentEnvironments = (app: DeployAppItem) => applicationEnvironments(app).filter(env => hasPermission(`deploy:${env}:${app.name}`));
  const selectableSources = codeSources.filter(source => isManualReleaseSource(source) && configuredAddress(source));
  const readyTargets = targets.filter(usableTarget);
  const repositoryMode = editor?.kind === "register" && sourceMode === "repository";
  const selectedRepository = repositories?.find(repository => repository.id === repoId);
  const repoPreview = selectedRepository && branches?.includes(branch) && repositoryDraft?.repositoryId === repoId && repositoryDraft.branch === branch ? repositoryDraft : null;
  const defaultBranch = selectedRepository?.defaultBranch;
  const deployAppId = editor?.kind === "deploy" ? editor.app.appId : undefined;
  const targetId = form.targetId;
  const accessKey = deployAppId && targetId ? `${deployAppId}:${targetId}` : "";
  const pull = access?.key === accessKey ? access.value : undefined;
  const canPull = pull && ["not-managed", "registered", "verified"].includes(pull.state);
  useEffect(() => {
    if (canWrite && registerRepository && handledShortcut.current !== registerRepository) {
      // An explicit `?register=<id>` entry replaces any pending restore, including a stale draft branch.
      preferredSelection.current = { repositoryId: registerRepository };
      unavailableRepositories.current.clear();
      setEditor({ kind: "register" });
      setSourceMode("repository");
      setRepositories(null);
      setRepoId(""); setBranch(""); setBranches(null);
      setRepoPreview(null); setRepoLoadError(null); setBranchLoadError(null);
      setError(null); setErrorItems(null);
    }
    handledShortcut.current = registerRepository;
  }, [canWrite, registerRepository]);
  useEffect(() => {
    if (handledEntry.current) return;
    handledEntry.current = true;
    const draft = readRegisterDraft(browserDraftStorage());
    // An explicit entry is a fresh navigation intent and wins over a stale draft for a different repository.
    const resolved = resolveRegisterEntry({ explicitRepository: registerRepository, draft });
    if (draft) clearRegisterDraft(browserDraftStorage());
    if (!registerRepository) preferredSelection.current = resolved.repositoryId ? { repositoryId: resolved.repositoryId, branch: resolved.branch } : undefined;
    // The restored notice is announced only after the repository AND branch have actually been matched in the dialog.
    const register = canWrite && (registerMode === "manual" || openRegister || manageSources && !preferredSource);
    if (register) {
      open({ kind: "register" });
      if (registerMode === "manual") setSourceMode("manual");
    }
    if (manageSources) setSourcesDialog({ open: true, create: addSource, focus: preferredSource });
  // Entry parameters are consumed once; later navigation goes through links and buttons.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!repositoryMode) return;
    let cancelled = false;
    request<RepositoryItem[]>("repositories?forRelease=1").then(items => {
      if (!cancelled) {
        const pending = preferredSelection.current;
        const candidate = pending?.repositoryId;
        const available = items.filter(item => !unavailableRepositories.current.has(item.id));
        setRepositories(available); setRepoLoadError(null);
        setRepoId(current => {
          const chosen = available.some(item => item.id === (candidate ?? current)) ? (candidate ?? current) : "";
          // The pending branch belongs to the pending repository only. If that repository is not the one
          // that ends up selected (removed, inaccessible, or a different explicit entry), drop the branch
          // instead of letting the next repository inherit a same-named branch.
          if (pending && pending.repositoryId !== chosen) preferredSelection.current = undefined;
          return chosen;
        });
      }
    }, (failure: RequestFailure) => { if (!cancelled) setRepoLoadError(failure.code); });
    return () => { cancelled = true; };
    // `registerRepository` is part of the key: an explicit entry A → B re-render keeps `repositoryMode` true and
    // only resets the list to null in the shortcut effect. Without this dependency the effect never re-runs and the
    // dialog stays on "loading" forever; with it, the effect re-runs, the cleanup cancels the in-flight A request so
    // a late A response can never overwrite B, and the new request resolves with `preferredSelection` = B.
  }, [repositoryMode, retryRepositories, registerRepository]);
  useEffect(() => {
    if (!repositoryMode || !selectedRepository) return;
    let cancelled = false;
    async function load() {
      const names = new Set<string>();
      let page: number | null = 1;
      for (let index = 0; page !== null && index < 100; index++) {
        const result: BranchPage = await request<BranchPage>(`repositories/${encodeURIComponent(repoId)}/branches?page=${page}`);
        if (cancelled) return;
        for (const item of result.items) names.add(item.name);
        page = result.nextPage;
      }
      if (page !== null) throw new RequestFailure("REPO_BRANCH_LIST_INCOMPLETE");
      if (!cancelled) {
        setBranches([...names]); setBranchLoadError(null);
        const pending = preferredSelection.current;
        // Only the branch saved for THIS repository may be restored; any other pending branch is discarded.
        const preferred = pending?.repositoryId === repoId ? pending.branch : undefined;
        setBranch(current => {
          const chosen = names.has(current) ? current : preferred && names.has(preferred) ? preferred
            : defaultBranch && names.has(defaultBranch) ? defaultBranch : names.size === 1 ? [...names][0] : "";
          if (pending?.repositoryId === repoId) {
            preferredSelection.current = undefined;
            // Announce the restore only when the saved branch was actually found on this repository.
            if (preferred && names.has(preferred) && chosen === preferred) setRestoredSelection({ repositoryId: repoId, branch: chosen });
          }
          return chosen;
        });
      }
    }
    void load().catch((failure: RequestFailure) => { if (!cancelled) setBranchLoadError(failure.code); });
    return () => { cancelled = true; };
  }, [repositoryMode, selectedRepository, repoId, defaultBranch, retryBranches]);
  useEffect(() => {
    if (!accessKey) return;
    let cancelled = false;
    request<RepositoryPullAccess>(`apps/${deployAppId}/pull-access?targetId=${targetId}`).then(value => {
      if (!cancelled) setAccess({ key: accessKey, value });
    }, () => { if (!cancelled) setAccess({ key: accessKey, value: null }); });
    return () => { cancelled = true; };
  }, [accessKey, deployAppId, targetId, retryAccess]);
  // The origin preview is keyed by the app DECLARATION too (manifestDigest). After a sync the dialog adopts the
  // refreshed row (D2): the old D1 preview no longer matches this key, so it is never shown as if it described D2,
  // and the effect below fetches a fresh preview for the new declaration.
  const declarationDigest = editor?.kind === "deploy" ? editor.app.manifestDigest : "";
  const [retryOriginPreview, setRetryOriginPreview] = useState(0);
  // The retry counter is part of the key: a reload that reads back the SAME digest must still invalidate the previous
  // preview in the same render (no window where the old key matches while a new request is pending), and a late
  // response from the previous generation can never be reused because it carries the old key.
  const originKey = accessKey && form.envName && declarationDigest ? `${accessKey}:${form.envName}:${declarationDigest}:${retryOriginPreview}` : "";
  const [originPreview, setOriginPreview] = useState<{ key: string; domains?: string[]; origin?: string | null; error?: string }>();
  // A pending generation has no matching key, so currentOrigin is undefined immediately (never the previous preview).
  const currentOrigin = originPreview?.key === originKey ? originPreview : undefined;
  const envName = form.envName;
  useEffect(() => {
    if (!originKey) return;
    let cancelled = false;
    setOriginPreview(undefined);
    // The request carries the declaration digest the dialog is showing; Core checks it against the row it reads and
    // echoes the digest it computed the preview for. A response for ANY other digest is refused here (D2→D3→D2 can
    // otherwise land a D3 preview on a D2 dialog), and the mismatch is surfaced as a recoverable preview error.
    request<{ domains: string[]; origin: string | null; manifestDigest?: string }>(`apps/${deployAppId}/origin-preview`, "POST",
      { envName, targetId, expectedManifestDigest: declarationDigest }).then(value => {
      if (cancelled) return;
      // Same code Core uses for a digest mismatch, so the existing recoverable "configuration changed" message
      // and the manual refresh button apply without a new error surface.
      if (value.manifestDigest !== declarationDigest) { setOriginPreview({ key: originKey, error: "DEPLOY_CONFIGURATION_CHANGED" }); return; }
      setOriginPreview({ key: originKey, domains: value.domains, origin: value.origin });
    }, failure => {
      if (!cancelled) setOriginPreview({ key: originKey, error: failure instanceof RequestFailure ? failure.code : "FAILED" });
    });
    return () => { cancelled = true; };
  }, [originKey, deployAppId, envName, targetId, retryOriginPreview]);
  // A refreshed declaration (D2) may no longer declare the environment that was selected under D1. That selection is
  // obsolete: drop it (and its Target) instead of letting a submit target an environment that D2 does not have. The
  // submit guard below also refuses while no current environment / fresh origin preview is loaded.
  const declarationEnvironments = editor?.kind === "deploy" ? deploymentEnvironments(editor.app) : [];
  const environmentObsolete = editor?.kind === "deploy" && !!form.envName && !declarationEnvironments.includes(form.envName);
  useEffect(() => {
    if (!environmentObsolete) return;
    const app = editor?.kind === "deploy" ? editor.app : undefined;
    if (!app) return;
    const envName = declarationEnvironments[0] ?? "";
    setAccess(undefined);
    setForm(previous => ({ ...previous, envName, targetId: envName ? previousTarget(app, envName) : "" }));
    setRetryAccess(value => value + 1);
    setRetryOriginPreview(value => value + 1);
  }, [environmentObsolete]);
  const watching = deployments.some(row => row.isPending);
  useEffect(() => {
    if (!watching || refreshing) return;
    let disposed = false;
    let fetching = false;
    const timer = setInterval(async () => {
      if (fetching) return;
      fetching = true;
      try {
        const rows = await request<DeploymentRow[]>("deployments");
        if (!disposed) {
          setDeployments(rows);
          if (!rows.some(row => row.isPending)) router.refresh();
        }
      } catch { /* Keep the last visible results; manual refresh remains available. */ }
      finally { fetching = false; }
    }, 5_000);
    return () => { disposed = true; clearInterval(timer); };
  }, [watching, refreshing, router]);
  const date = (value: string | null) =>
    value ? new Intl.DateTimeFormat(locale, { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }).format(new Date(value)) + " UTC" : t.common.notChecked;
  const message = (code: string) => (t.errors as Record<string, string>)[code] || (t.errors as Record<string, string>)[code.split(":")[0]] || t.errors.FAILED;
  const stateLabel = (state: string) => (t.states as Record<string, string>)[state] || state;
  const appName = (appId: string) => apps.find((app) => app.appId === appId)?.displayName || appId;
  const sourceFor = (app: DeployAppItem) => codeSources.find(row => row.codeSourceId === app.codeSourceId);
  const targetName = (targetId: string) => targets.find((target) => target.targetId === targetId)?.name || targetId;
  // Deploy pre-check for managed repository applications: the branch head is compared with the saved declaration and the running revision.
  const deployRepository = editor?.kind === "deploy" ? sourceFor(editor.app)?.repository : undefined;
  const deployBranch = editor?.kind === "deploy" ? applicationSource(editor.app).branch : undefined;
  const precheckKey = deployRepository && deployBranch ? deployRepository.id + "@" + deployBranch : "";
  useEffect(() => {
    if (!precheckKey) { setPrecheck(undefined); return; }
    // After REPO_PREVIEW_STALE the preview is NOT refreshed automatically (not even when the editor switches back to
    // "deploy" from the volume confirmation): the user must explicitly re-check, and only that click clears the gate.
    if (stalePreview) return;
    let cancelled = false;
    setPrecheck(undefined);
    const repositoryId = deployRepository!.id; const branch = deployBranch!;
    const generation = ++precheckGeneration.current;
    request<RepositoryPreview>("apps/from-repository/preview", "POST", { repositoryId, branch })
      .then(value => {
        // Both guards matter: `cancelled` covers ordinary effect cleanups, `generation` covers the window in which a
        // stale result has arrived but React has not yet re-run this effect (so cleanup has not flipped `cancelled`).
        if (!cancelled && generation === precheckGeneration.current) {
          setPrecheck({ key: precheckKey, tip: value.commitSha, digest: value.manifestDigest });
        }
      }, () => { if (!cancelled && generation === precheckGeneration.current) setPrecheck({ key: precheckKey, failed: true }); });
    return () => { cancelled = true; };
  }, [precheckKey, deployRepository, deployBranch, retryPrecheck, stalePreview]);
  const tip = precheck?.key === precheckKey ? precheck : undefined;
  /** The ONLY way out of a stale preview: an explicit click that clears the gate and starts a NEW generation. */
  function requestRecheck() {
    // Invalidate any still-in-flight response immediately; the effect will start the next generation on re-render.
    precheckGeneration.current += 1;
    setSyncedDigestMismatch(false);
    setDeclarationConflict(false);
    setPrecheck(undefined); setStalePreview(false); setRetryPrecheck(value => value + 1);
  }
  /**
   * The origin preview was refused because the declaration moved underneath the dialog (D1 shown, D2 stored). A plain
   * retry would resend D1 forever. Instead: re-read the app row, adopt D2 in the editor (the environment effect then
   * discards an environment D2 no longer has), invalidate the old pre-check / command so nothing stale can be
   * submitted, and leave the user on the explicit re-check path. The origin effect refetches bound to D2 on its own.
   */
  async function recoverOriginConflict() {
    if (editor?.kind !== "deploy") return;
    const appId = editor.app.appId;
    await run(async () => {
      let refreshed: DeployAppItem | undefined;
      try { refreshed = (await request<DeployAppItem[]>("apps")).find(row => row.appId === appId); }
      catch { setSyncedReadFailed(true); return; }
      if (!refreshed) { setSyncedReadFailed(true); return; }
      setSyncedReadFailed(false);
      setApps(previous => previous.map(row => row.appId === appId ? refreshed! : row));
      invalidateStalePreview();
      setEditor({ kind: "deploy", app: refreshed, env: form.envName });
      // D1→D2→D1: the reloaded digest can equal the one the editor already shows, so the origin effect dependencies
      // would NOT change and the old error would stick. Force a NEW digest-bound origin request explicitly.
      setRetryOriginPreview(value => value + 1);
      // A manual Git / image source has NO repository branch to pre-check: once the current declaration is adopted
      // and its digest-bound origin preview has landed, there is nothing else to re-check, so the gate can open.
      // The submit stays disabled until that origin preview is loaded (currentOrigin is part of the disabled guard).
      if (!deployRepository) { setStalePreview(false); setDeclarationConflict(false); }
    });
  }
  // Compare against the selected Target only. A healthy deployment on another Target says nothing about this one,
  // and `lastHealthy` is a historical record, not an assertion about what is running right now.
  const selectedTargetHistory = editor?.kind === "deploy" && form.targetId
    ? targetDeployments(editor.app.appId, form.envName, form.targetId, deployments) : null;
  const targetHealth = selectedTargetHistory ? targetHealthState(selectedTargetHistory.history, selectedTargetHistory.lastHealthy) : null;
  const runningRevision = targetHealth?.kind === "healthy" ? targetHealth.sourceRevision : null;
  const healthLabel = (kind: string | undefined) => kind === "unhealthy" ? d.noHealthyDeploymentOnTarget
    : kind === "healthy-unrecorded" ? d.healthyRevisionUnrecorded : d.noDeploymentOnTarget;
  const declarationChanged = editor?.kind === "deploy" && !!tip?.tip && !!tip.digest && tip.digest !== editor.app.manifestDigest;
  const registrationHref = "/deployments?register=1";
  const repositoriesHref = "/repositories?returnTo=" + encodeURIComponent(registrationHref);
  function leaveForOnboarding() { if (repoId) saveRegisterDraft({ repositoryId: repoId, branch: branch || undefined }, browserDraftStorage()); }
  function previousTarget(app: DeployAppItem, env: string) {
    const lastId = environmentDeployments(app.appId, env, deployments).latest?.targetId;
    // Never substitute another target after an existing target stopped being usable.
    return lastId ? (readyTargets.some(target => target.targetId === lastId) ? lastId : "") :
      readyTargets.length === 1 ? readyTargets[0].targetId : "";
  }
  function open(kind: Editor) {
    setAccess(undefined);
    if (kind?.kind === "register") {
      // Keep a pending restore (preferredSelection): the repository and branch effects consume it once and clear
      // it themselves. Clearing it here would discard the selection the user just returned with.
      unavailableRepositories.current.clear();
      setSourceMode("repository"); setRepoId(""); setBranch(""); setBranches(null);
      setRepositories(null); setRepoPreview(null); setRepoLoadError(null); setBranchLoadError(null);
      setRestoredSelection(null);
      // The declaration is never restored from the draft: the preview is cleared so it must be read again.
    }
    const environments = kind?.kind === "deploy" ? deploymentEnvironments(kind.app) : [];
    const envName = kind && "env" in kind && kind.env ? kind.env : environments[0] ?? "";
    setForm({ codeSourceId: selectableSources.length === 1 ? selectableSources[0].codeSourceId : "", manifestYaml: "",
      manifestText: "", envName, key: "", value: "", overridesText: "",
      targetId: kind?.kind === "deploy" ? previousTarget(kind.app, envName) : "",
      displayName: kind?.kind === "display-name" ? kind.app.displayName : "" });
    setError(null); setErrorItems(null); setNotice(null); setPreview(null); setIntegration(null);
    // A stale pre-check belongs to the dialog that produced it; never carry it into a newly opened one.
    setStalePreview(false);
    setEditor(kind);
  }

  function closeEditor() {
    setEditor(null);
    if (registerRepository || registerMode || openRegister || manageSources) router.replace("/deployments", { scroll: false });
  }

  async function importManifest(file: File | undefined, field: "manifestYaml" | "manifestText") {
    if (!file) return;
    setError(null); setPreview(null);
    if (file.size > 262144) { setError(d.fileTooLarge); return; }
    try {
      const contents = await file.text();
      setForm(previous => ({ ...previous, [field]: contents }));
    } catch { setError(t.errors.FAILED); }
  }

  async function run(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(null); setErrorItems(null);
    try { await work(); }
    catch (failure) {
      if (failure instanceof RequestFailure) {
        setError(message(failure.code));
        const body = failure.body as { errors?: { field: string; message: string }[] } | undefined;
        if (Array.isArray(body?.errors)) setErrorItems(body.errors);
      } else setError(t.errors.FAILED);
      setTimeout(() => errorRef.current?.focus(), 0);
    } finally { setBusy(false); }
  }

  async function reloadApps() { setApps(await request<DeployAppItem[]>("apps")); setTargets(await request<DeployTargetItem[]>("targets")); }
  async function reloadDeployments() {
    setDeployments(await request<DeploymentRow[]>("deployments"));
  }

  async function runPreview(): Promise<Preview> {
    const result = await request<{ manifest: Record<string, unknown>; domainConflicts: string[] }>("apps/preview", "POST", { manifestYaml: form.manifestYaml });
    const next: Preview = { ok: result.domainConflicts.length === 0, conflicts: result.domainConflicts, errors: [] };
    setPreview(next);
    return next;
  }

  async function previewRepository() {
    setRepoPreview(null);
    try {
      const result = await request<RepositoryPreview>("apps/from-repository/preview", "POST", { repositoryId: repoId, branch });
      setRepoPreview({ ...result, repositoryId: repoId, branch });
    } catch (failure) {
      recoverRepositorySelection(failure);
      throw failure;
    }
  }

  function recoverRepositorySelection(failure: unknown) {
    if (!(failure instanceof RequestFailure)) return;
    if (unavailableRepositoryCodes.has(failure.code)) {
      unavailableRepositories.current.add(repoId);
      setRepoId(""); setRepositories(null); setBranches(null); setBranch("");
      setRepoPreview(null); setRepoLoadError(null); setBranchLoadError(null);
      setRetryRepositories(value => value + 1);
    } else if (failure.code === "REPO_BRANCH_NOT_FOUND") {
      setRepoPreview(null); setBranches(null); setBranch(""); setBranchLoadError(null);
      setRetryBranches(value => value + 1);
    } else if (failure.code === "REPO_PREVIEW_STALE" || failure.code === "REPO_MANIFEST_NOT_FOUND") {
      setRepoPreview(null);
    }
  }

  async function grantSelectedTarget() {
    if (!pull?.repositoryId) return;
    await request(`repositories/${pull.repositoryId}/grants`, "POST", { targetId });
    setAccess(undefined); setRetryAccess(value => value + 1);
  }

  async function openIntegration(app: DeployAppItem) {
    open({ kind: "integration", app });
    await run(async () => { setIntegration(await request<IntegrationRow[]>(`apps/${app.appId}/integration`)); });
  }

  async function submit() {
    if (!editor) return;
    // A stale preview is a hard gate: no submit path (deploy, sync, volume confirmation) may proceed until the
    // user has explicitly re-checked and a fresh preview has landed. This also covers a stale result that arrived
    // after the disabled attribute was painted but before the click handler ran.
    if (stalePreview) return;
    await run(async () => {
      if (editor.kind === "register") {
        let app: DeployAppItem;
        if (repositoryMode) {
          if (!repoPreview || repoPreview.domainConflicts.length) return;
          try {
            app = await request<DeployAppItem>("apps/from-repository", "POST", { repositoryId: repoId, branch, expectedCommitSha: repoPreview.commitSha });
          } catch (failure) {
            recoverRepositorySelection(failure);
            throw failure;
          }
        } else {
          const check = await runPreview();
          if (!check.ok) return;
          app = await request<DeployAppItem>("apps", "POST", { codeSourceId: form.codeSourceId, manifestYaml: form.manifestYaml });
        }
        setApps(previous => [...previous, app]);
        setNewApp(app.appId);
        setEditor(null);
        router.push(applicationDeploymentHref(app.appId));
        setNotice(d.registered);
        router.refresh();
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
      } else if (editor.kind === "display-name") {
        await request("apps/" + editor.app.appId + "/display-name", "PATCH", { displayName: form.displayName.trim() });
        await reloadApps();
        setEditor(null); setNotice(t.confirm.done); router.refresh();
      } else if (editor.kind === "deploy") {
        // Guard at the submit ENTRY, not only on the disabled attribute: the click may run after the declaration was
        // refreshed but before React painted. Require an environment that the CURRENT declaration still has and an
        // origin preview loaded for the CURRENT declaration (its key carries the digest).
        if (environmentObsolete || !declarationEnvironments.includes(form.envName) || !currentOrigin?.domains || !!currentOrigin.error) return;
        let app = editor.app;
        setSyncedDeclarationChanged(false);
        if (declarationChanged && tip?.tip) {
            const digestBefore = editor.app.manifestDigest;
          // Syncing is a separate persisted step: a rejected deployment leaves the synced declaration visible for a retry.
          let synced: { manifestDigest: string };
          try {
            synced = await request<{ manifestDigest: string }>("apps/" + app.appId + "/manifest/sync", "POST",
              { expectedCommitSha: tip.tip, expectedManifestDigest: app.manifestDigest });
          } catch (failure) {
            // The sync endpoint can itself report that the branch moved. It must go through the SAME stale handling
            // as the deploy submit: drop the old SHA/digest/command so nothing can be resubmitted from this preview.
            if (isStalePreview(failure)) invalidateStalePreview();
            else if (isDeclarationConflict(failure)) invalidateForDeclarationConflict();
            throw failure;
          }
          // The sync response is the CONFIRMED baseline from now on. Adopt it immediately, BEFORE any follow-up read,
          // so a failing GET /apps can never throw the new digest away (a later stale retry would then resync against
          // the OLD digest). The read below only enriches the app row; it never decides which baseline is authoritative.
          app = { ...app, manifestDigest: synced.manifestDigest };
          setSyncedReadFailed(false);
          setSyncedDigestMismatch(false);
          let readFailed = false;
          try {
            const refreshed = (await request<DeployAppItem[]>("apps")).find(row => row.appId === app.appId);
            // Only a row that AGREES with the sync response may replace the app snapshot. If another session already moved
            // the declaration again (D2 != D1), the refreshed row describes a different baseline than the one this preview
            // was built on: merging it would submit a mixed payload (old pre-check SHA + D2). Stop this deployment instead,
            // discard the old preview/command, and require an explicit re-check and a fresh sync.
            if (refreshed && refreshed.manifestDigest !== synced.manifestDigest) {
              invalidateStalePreview();
              setSyncedDigestMismatch(true);
              setApps(previous => previous.map(row => row.appId === refreshed.appId ? refreshed : row));
              setEditor({ kind: "deploy", app: refreshed, env: form.envName });
              return;
            }
            if (refreshed) app = refreshed;
          } catch {
            // Keep the confirmed baseline; the dialog stays usable and the user can refresh the list explicitly.
            readFailed = true;
            setSyncedReadFailed(true);
          }
          // ANY declaration change stops this submit. The origin preview, the pull-access check and the selected
          // environment in this closure were all computed for the OLD declaration (origin URL / scheme / port may have
          // changed even when the domain list did not, and a failed GET /apps says nothing about what changed). The
          // dialog adopts the new digest, its effects refetch the origin preview bound to that digest and discard an
          // environment the new declaration no longer has, and the user confirms the NEW preview before submitting.
          if (app.manifestDigest !== digestBefore) {
            setSyncedDeclarationChanged(true);
            // Only a row that was actually re-read may update the list; after a failed GET the confirmed digest is
            // kept for the dialog but the stale manifest must not be written back into the app list.
            if (!readFailed) setApps(previous => previous.map(row => row.appId === app.appId ? app : row));
            setSyncedTip(tip.tip ?? null);
            setEditor({ kind: "deploy", app, env: form.envName });
            return;
          }
          setApps(previous => previous.map(row => row.appId === app.appId ? app : row));
          setSyncedTip(tip.tip ?? null);
          setEditor({ kind: "deploy", app, env: form.envName });
        }
        if (deployRepository && (!tip?.tip || !tip.digest || tip.failed)) throw new Error("Repository preview unavailable");
        const fingerprint = JSON.stringify([app.appId, form.envName, form.targetId, app.manifestDigest, tip?.tip ?? null]);
        if (!deploymentCommand.current || deploymentCommand.current.fingerprint !== fingerprint)
          deploymentCommand.current = { fingerprint, id: crypto.randomUUID() };
        await submitDeploy({ appId: app.appId, envName: form.envName, targetId: form.targetId, manifestDigest: app.manifestDigest,
          clientCommandId: deploymentCommand.current.id, ...(deployRepository && tip?.tip ? { expectedCommitSha: tip.tip } : {}) }, app);
      } else if (editor.kind === "remove-app") {
        await request(`apps/${editor.app.appId}`, "DELETE");
        await reloadApps(); await reloadDeployments();
        router.push("/deployments");
        setEditor(null); setNotice(t.confirm.done);
      } else if (editor.kind === "confirm-volumes") {
        try {
          await submitDeploy({ ...editor.pending, confirmVolumesRemoved: true }, editor.app);
        } catch (failure) {
          // A stale volume confirmation must not leave the OLD payload (old SHA/digest/command) sitting in the dialog,
          // where a second click would resubmit it. Fall back to the deploy dialog; the shared stale handling below has
          // already cleared the preview and the reusable command, so only a fresh pre-check can produce a new payload.
          if (isStalePreview(failure) || isDeclarationConflict(failure)) {
            if (isDeclarationConflict(failure)) invalidateForDeclarationConflict();
            setForm(current => ({ ...current, envName: editor.pending.envName, targetId: editor.pending.targetId }));
            setEditor({ kind: "deploy", app: editor.app, env: editor.pending.envName });
          }
          throw failure;
        }
      }
    });
  }

  function isStalePreview(failure: unknown): boolean {
    return failure instanceof RequestFailure && failure.code === "REPO_PREVIEW_STALE";
  }
  function isDeclarationConflict(failure: unknown): boolean {
    return failure instanceof RequestFailure && failure.code === "DEPLOY_CONFIGURATION_CHANGED";
  }
  /** Shared handling for a submit refused by a moved declaration: drop every stale payload and require reload + re-check. */
  function invalidateForDeclarationConflict() {
    invalidateStalePreview();
    setDeclarationConflict(true);
  }

  /**
    * Single entry point for every REPO_PREVIEW_STALE path (deploy submit, volume confirmation, manifest sync).
    * Discards the old tip/digest and the reusable client command, and holds the dialog on an explicit re-check:
    * the submit button stays disabled until a fresh pre-check succeeds and yields a NEW SHA and digest.
    */
  function invalidateStalePreview() {
    // Synchronously invalidate every in-flight pre-check: a response that lands before React re-runs the effect
    // must not be able to clear the stale gate or re-populate the discarded tip.
    precheckGeneration.current += 1;
    deploymentCommand.current = undefined;
    setPrecheck(current => current ? { ...current, tip: undefined, digest: undefined, failed: false } : current);
    setSyncedTip(null);
    setSyncedDigestMismatch(false);
    setSyncedDeclarationChanged(false);
    setDeclarationConflict(false);
    setStalePreview(true);
  }

  async function submitDeploy(payload: DeployRequest, appSnapshot: DeployAppItem) {
    try {
      const result = await request<DeployTriggerResult>(`apps/${payload.appId}/deploy`, "POST", payload);
      setDeployments(previous => [result.deployment, ...previous.filter(row => row.deploymentId !== result.deployment.deploymentId)]);
      setEditor(null); setSyncedTip(null);
      if (result.deployment.attemptPhase !== "unknown") deploymentCommand.current = undefined;
      setNotice(result.deployment.attemptPhase === "unknown" ? t.attempts.unconfirmed : t.deployments.deployed);
      router.refresh();
    } catch (failure) {
      if (failure instanceof RequestFailure && failure.code === "CONFIRM_VOLUMES_REMOVAL") {
        const body = failure.body as { volumes?: string[] } | undefined;
        // Use the app snapshot that BUILT the request (it may be newer than the current render editor.app, e.g. right
        // after a successful manifest sync). Falling back to the editor would carry the pre-sync digest into the
        // confirmation and then into the next sync as a wrong expectedManifestDigest.
        const app = appSnapshot ?? apps.find(row => row.appId === payload.appId);
        if (app) setEditor({ kind: "confirm-volumes", app, pending: { ...payload, confirmVolumesRemoved: true }, volumes: Array.isArray(body?.volumes) ? body!.volumes! : null });
        return;
      }
      if (failure instanceof RequestFailure && failure.code === "MANAGED_REPOSITORY_GRANT_REQUIRED") {
        setAccess(undefined); setRetryAccess(value => value + 1);
      }
      if (isStalePreview(failure)) invalidateStalePreview();
      else if (isDeclarationConflict(failure)) invalidateForDeclarationConflict();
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

  const currentResult = historyView && filterResult === "none" ? "all" : filterResult;
  const resultMatches = (row?: DeploymentRow) => currentResult === "all" ||
    (currentResult === "pending" ? !!row?.isPending : currentResult === "none" ? !row : row?.attemptPhase === currentResult);
  const visibleDeployments = deployments.filter(row => (detailId ? row.appId === detailId : filterApp === "all" || row.appId === filterApp)
    && (detailEnv ? row.envName === detailEnv : filterEnv === "all" || row.envName === filterEnv)
    && (!selectedTarget || row.targetId === selectedTarget) && (!selectedAttempt || row.deploymentId === selectedAttempt) && resultMatches(row));
  const addApp = canWrite && <Button size="sm" disabled={busy} onClick={() => open({ kind: "register" })}><Plus className="size-4" />{d.registerApp}</Button>;
  const allEnvs = [...new Set([...apps.flatMap(applicationEnvironments), ...deployments.map(row => row.envName)])].sort();
  const visibleApps = apps.flatMap(app => {
    const source = applicationSourceLabel(app, sourceFor(app));
    if (query && ![app.displayName, app.name, source.location, source.name ?? "", source.address].some(value => value.toLowerCase().includes(query.toLowerCase().trim()))) return [];
    const summary = summarizeApplication(app, deployments, {
      env: filterEnv === "all" ? undefined : filterEnv, target: filterTarget === "all" ? undefined : filterTarget,
    }, resultMatches);
    return summary ? [{ app, ...summary }] : [];
  });
  const phase = (row: DeploymentRow | undefined) => row
    ? row.attemptPhase === "legacy" ? stateLabel(row.state) : t.attempts[row.attemptPhase] : d.noRun;
  const sourceRow = codeSources.find(row => row.codeSourceId === form.codeSourceId);
  const releaseSummary = editor?.kind === "deploy" ? applicationSource(editor.app) : null;
  const deployDomains = currentOrigin?.domains ?? [];
  const envValues = editor?.kind === "deploy" ? Object.entries((editor.app.manifest.env ?? {}) as Record<string, { kind: string; required?: boolean }>) : [];
  const knownEnvironments = selectedApp ? [...new Set([...applicationEnvironments(selectedApp), ...deployments.filter(row => row.appId === selectedApp.appId).map(row => row.envName)])] : [];
  const historyLink = detailId ? deploymentHistoryHref(detailId, detailEnv) :
    deploymentHistoryHref(undefined, filterEnv === "all" ? undefined : filterEnv, filterTarget === "all" ? undefined : filterTarget);
  const historyTargets: [string, string][] = targets.map(target => [target.targetId, target.name]);
  if (selectedTarget && !targets.some(target => target.targetId === selectedTarget)) historyTargets.push([selectedTarget, targetName(selectedTarget)]);
  const repoDomains = Object.entries(repoPreview?.manifest.domains as Record<string, string[]> | undefined ?? {});
  const repoConfig = Object.keys(repoPreview?.manifest.env ?? {});
  const filterHeading = historyView ? d.allDeployments : t.deployments.title;


  async function refresh() {
    await run(async () => {
      setRefreshing(true);
      try {
        const [nextApps, nextTargets, nextSources, nextDeployments] = await Promise.all([
          request<DeployAppItem[]>("apps"),
          request<DeployTargetItem[]>("targets"),
          request<CodeSourceItem[]>("code-sources"),
          request<DeploymentRow[]>("deployments"),
        ]);
        setApps(nextApps);
        setTargets(nextTargets);
        setCodeSources(nextSources);
        setDeployments(nextDeployments);
        router.refresh();
      } finally { setRefreshing(false); }
    });
  }

  return (
    <div className="space-y-6">
      <WorkspacePageHeading title={t.deployments.title} description={t.deployments.description} />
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

      {!detailId && !historyView && (readyTargets.length === 0 || apps.length === 0) && <Card>
        <WorkspaceSectionHeading title={d.setup} description={d.prereqHint} actions={apps.length === 0 ? addApp : undefined} />
        <CardContent>
          <ol className="space-y-3 text-sm">
            <li className="flex flex-wrap items-center gap-2"><span>1.</span>
              <Link className="text-primary underline underline-offset-4" href="/repositories">{d.managedRepository}</Link>
              <Button type="button" variant="link" size="sm" className="h-auto p-0 text-primary underline underline-offset-4"
                onClick={() => { open({ kind: "register" }); setSourceMode("manual"); }}>{d.manualSource}</Button>
            </li>
            <li className="flex flex-wrap items-center gap-2"><span>2. {t.targets.title}</span>
              <Badge variant={readyTargets.length ? "secondary" : "outline"}>{readyTargets.length ? d.ready : d.noUsableTarget}</Badge>
              {!readyTargets.length && <Link className="text-primary underline underline-offset-4" href="/deploy-targets">{canWrite ? d.addTarget : t.targets.title}</Link>}
            </li>
          </ol>
        </CardContent>
      </Card>}

      {!detailId && !historyView && <Card>
        <WorkspaceSectionHeading title={t.deployments.title} actions={<>
          <Button variant="outline" size="sm" asChild><Link href={historyLink}><History />{d.allDeployments}</Link></Button>
          <Button variant="outline" size="sm" disabled={busy} onClick={refresh}><RefreshCw />{t.common.refresh}</Button>
          {apps.length > 0 && addApp}
        </>} />
        <CardContent className="space-y-4">
          {apps.length > 0 && <DeliveryFilters t={t} appSearch={{ query, setQuery }} allEnvs={allEnvs} targets={targets.map(target => [target.targetId, target.name])}
            env={[filterEnv, setFilterEnv]} target={[filterTarget, setFilterTarget]} result={[filterResult, setFilterResult]} />}
          {refreshing ? <SkeletonRegion label={t.apps.loading}><SkeletonRows /></SkeletonRegion> :
            visibleApps.length === 0 ? <EmptyState icon={<Package />} title={apps.length ? d.noMatch : t.apps.noApps} description={apps.length ? undefined : t.apps.emptyHint} /> :
            <Table><TableHeader><TableRow><TableHead>{t.deployments.appName}</TableHead><TableHead>{d.sourceTitle}</TableHead><TableHead>{d.overview}</TableHead>
              <TableHead>{d.latest}</TableHead><TableHead>{d.attention}</TableHead><TableHead>{t.common.actions}</TableHead></TableRow></TableHeader>
              <TableBody>{visibleApps.map(({ app, latest, environments }) => {
                const src = applicationSource(app);
                const source = sourceFor(app);
                const label = applicationSourceLabel(app, source);
                const attention = environments.flatMap(({ env, latest: attempt, verified }) => {
                  const connection = verified && declarations?.find(row => row.deploymentAttempt === verified.deploymentId);
                  const target = attempt && targets.find(row => row.targetId === attempt.targetId);
                  const { releaseFailed, releaseUnconfirmed, targetIssue, integrationIssue } = environmentAttention(attempt, target, connection);
                  const issues = [
                    releaseFailed && t.attempts.failed,
                    releaseUnconfirmed && t.attempts.unknown,
                    targetIssue && (targetIssue === "probe" ? t.health.probeBad : d.targetUnavailable),
                    integrationIssue && declarationLabel(integrationIssue, locale === "zh-CN"),
                  ].filter(Boolean);
                  return issues.length ? [{ env, issues }] : [];
                });
                return <TableRow key={app.appId}>
                  <TableCell><Link className="font-medium text-primary hover:underline" href={applicationDeploymentHref(app.appId)}>{app.displayName}</Link></TableCell>
                  <TableCell className="max-w-60 whitespace-normal">
                    <span>{source?.repository ? d.managedRepository : label.name ?? (src.image ? d.image : d.repository)}</span>
                    <p className="break-all text-xs text-muted-foreground">{label.location}</p>
                  </TableCell>
                  <TableCell><div className="flex flex-wrap gap-1">{applicationEnvironments(app).map(env => <Badge key={env} variant="outline">{env}</Badge>)}</div></TableCell>
                  <TableCell><Badge variant={latest?.attemptPhase === "failed" ? "destructive" : "secondary"}>{phase(latest)}</Badge>
                    {latest && <p className="mt-1 text-xs text-muted-foreground">{latest.envName} · {targetName(latest.targetId)}</p>}</TableCell>
                  <TableCell className="min-w-36 whitespace-normal text-xs text-muted-foreground">
                    {attention.length ? <ul className="space-y-1">{attention.slice(0, 3).map(({ env, issues }) => <li key={env}><span className="font-medium text-foreground">{env}</span> · {issues.join(" · ")}</li>)}
                      {attention.length > 3 && <li><Link className="text-primary underline" href={applicationDeploymentHref(app.appId)}>+{attention.length - 3} · {d.viewDetails}</Link></li>}
                    </ul> : d.none}
                  </TableCell>
                  <TableCell><Button variant="outline" size="sm" asChild><Link href={applicationDeploymentHref(app.appId)}>{d.viewDetails}</Link></Button></TableCell>
                </TableRow>;
              })}</TableBody></Table>}
        </CardContent>
      </Card>}

      {(detailId || historyView) && <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" asChild><Link href={selectedApp && historyView ? applicationDeploymentHref(selectedApp.appId, detailEnv) : "/deployments"}>{d.back}</Link></Button>
        {selectedApp && !historyView && <Button variant="outline" size="sm" asChild><Link href={historyLink}><History />{d.allDeployments}</Link></Button>}
        <Button variant="outline" size="sm" disabled={busy} onClick={refresh}><RefreshCw />{t.common.refresh}</Button>
      </div>}
      {detailId && !selectedApp && !historyView && <EmptyState icon={<Package />} title={d.noMatch} />}
      {selectedApp && !historyView && <Card>
        <WorkspaceSectionHeading title={selectedApp.displayName} description={applicationSourceLabel(selectedApp, sourceFor(selectedApp)).location} actions={<>
          {canWrite && <Button variant="outline" size="sm" onClick={() => open({ kind: "display-name", app: selectedApp })}>{t.apps.displayName}</Button>}
          {canWrite && (() => { const source = sourceFor(selectedApp); return !!source && isManualReleaseSource(source); })() &&
            <Button variant="outline" size="sm" onClick={() => setSourcesDialog({ open: true, focus: sourceFor(selectedApp)?.codeSourceId })}>{d.manageSource}</Button>}
          {canWrite && <Button variant="outline" size="sm" onClick={() => open({ kind: "manifest", app: selectedApp })}>{t.apps.syncManifest}</Button>}
          <Button variant="outline" size="sm" onClick={() => void openIntegration(selectedApp)}>{t.integration.title}</Button>
          {canWrite && <Button variant="ghost" size="icon" aria-label={t.apps.remove} onClick={() => open({ kind: "remove-app", app: selectedApp })}><Trash2 /></Button>}
        </>} />
        <CardContent className="space-y-4">
          {selectedApp.displayNameSource === "override" && <div className="flex flex-wrap items-center gap-2 text-sm"><Badge variant="outline">{t.apps.displayNameSourceOverride}</Badge>
            <span className="text-muted-foreground">{selectedApp.displayName} · {selectedApp.name}</span></div>}
          {deploymentEnvironments(selectedApp).length > 0 && readyTargets.length === 0 && <Alert>
            <AlertDescription>{d.noUsableTarget} <Link className="text-primary underline underline-offset-4" href="/deploy-targets">{canWrite ? d.addTarget : t.targets.title}</Link></AlertDescription>
          </Alert>}
          {detailEnv && <Button variant="ghost" size="sm" asChild><Link href={applicationDeploymentHref(selectedApp.appId)}>{d.allEnvironments}</Link></Button>}
          {knownEnvironments.filter(env => !detailEnv || env === detailEnv).map(env => {
            const { latest, verified } = environmentDeployments(selectedApp.appId, env, deployments);
            const connection = declarations?.find(row => verified ? row.deploymentAttempt === verified.deploymentId : false);
            const publicLinks = connection?.state === "active" ? portalLinks[connection.serviceId] ?? [] : [];
            const declared = applicationEnvironments(selectedApp).includes(env);
            const previous = latest && targets.find(row => row.targetId === latest.targetId);
            const verifiedTarget = verified && targets.find(row => row.targetId === verified.targetId);
            const stale = verified && (verified.isStale || verifiedTarget?.lastProbeOk === false);
            return <section key={env} aria-label={env} className="space-y-4 rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold">{env}</h3>{!declared && <Badge variant="outline">{d.archivedEnvironment}</Badge>}
                  {previous && <Link className="text-sm text-primary underline-offset-4 hover:underline" href={`/deploy-targets?target=${encodeURIComponent(previous.targetId)}`}>{previous.name}</Link>}
                  {previous && !previous.lastProbeOk && <Badge variant="destructive">{t.health.probeBad}</Badge>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="ghost" size="sm" asChild><Link href={deploymentHistoryHref(selectedApp.appId, env)}>{d.allDeployments}</Link></Button>
                  {canWrite && declared && <>
                    <Button variant="outline" size="sm" onClick={() => open({ kind: "secret", app: selectedApp, env })}>{t.apps.secretFill}</Button>
                    <Button variant="outline" size="sm" onClick={() => open({ kind: "overrides", app: selectedApp, env })}>{t.apps.envOverrides}</Button>
                  </>}
                  {deploymentEnvironments(selectedApp).includes(env) && <Button size="sm" disabled={busy || readyTargets.length === 0 || !!latest?.isPending}
                    onClick={() => open({ kind: "deploy", app: selectedApp, env })}><Rocket />{t.apps.deploy}</Button>}
                </div>
              </div>
              <dl className="grid gap-4 text-sm sm:grid-cols-3">
                <div><dt className="mb-1 text-muted-foreground">{d.latest}</dt><dd><Badge variant={latest?.attemptPhase === "failed" ? "destructive" : "secondary"}>{phase(latest)}</Badge>
                  {latest && <p className="mt-1 text-xs text-muted-foreground">#{latest.deploymentId} · {date(latest.createdAt)}</p>}
                  {latest?.originFailureCode && <p className="mt-2 text-xs text-destructive">{message(latest.originFailureCode)}</p>}
                  {latest?.failureSummary && <details className="mt-2"><summary className="cursor-pointer text-xs">{t.deployments.failureTail}</summary>
                    <pre className="mt-1 max-h-32 max-w-80 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted p-2 text-xs">{latest.failureSummary.tail.join("\n")}</pre>
                  </details>}
                  {latest?.supplierConsoleUrl && <a className="mt-1 block text-xs text-primary underline" href={latest.supplierConsoleUrl} target="_blank" rel="noreferrer">{t.attempts.supplier}</a>}
                </dd></div>
                <div className="min-w-0"><dt className="mb-1 text-muted-foreground">{d.verified}</dt><dd>
                  {verified ? <>
                    <p>#{verified.deploymentId}{verified.sourceRevision ? " · " + verified.sourceRevision.slice(0, 12) : ""} · {targetName(verified.targetId)}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{d.runtime}: {stale ? t.deployments.staleLabel + " · " : ""}{stateLabel(verified.state)} · {date(verified.checkedAt)}</p>
                    {publicLinks.length > 0 && <div className="mt-2 text-xs">
                      <p className="text-muted-foreground">{d.portalAddress}</p>
                      {publicLinks.map(href => <a key={href} className="mt-1 block break-all text-primary underline" href={href} target="_blank" rel="noreferrer">{href}</a>)}
                    </div>}
                  </> : <span className="text-muted-foreground">{d.noVerified}</span>}
                </dd></div>
                <div><dt className="mb-1 text-muted-foreground">{d.integration}</dt><dd>
                  {connection ? <>
                    <Badge variant="outline">{declarationLabel(connection, locale === "zh-CN")}</Badge>
                    <Link className="mt-1 block text-xs text-primary underline" href={applicationServiceHref(connection.key)}>{d.viewService}</Link>
                  </> : <span className="text-muted-foreground">{declarations === null ? d.noServiceAccess : d.notObserved}</span>}
                </dd></div>
              </dl>
            </section>;
          })}
          {detailEnv && !knownEnvironments.includes(detailEnv) && <EmptyState icon={<Package />} title={d.noMatch} />}
        </CardContent>
      </Card>}

      {historyView && <Card>
        <WorkspaceSectionHeading title={filterHeading} description={t.attempts.description} />
        <CardContent>
          {(detailId || detailEnv || selectedTarget) && <div className="mb-3 flex flex-wrap gap-2" aria-label={d.historyScope}>
            {detailId && <Badge variant="outline">{t.deployments.appName}: {appName(detailId)}</Badge>}
            {detailEnv && <Badge variant="outline">{t.deployments.envName}: {detailEnv}</Badge>}
            {selectedTarget && <Badge variant="outline">{t.deployments.target}: {targetName(selectedTarget)}</Badge>}
          </div>}
          <DeliveryFilters t={t} appSelect={!detailId ? { apps, value: filterApp, set: setFilterApp } : undefined}
            allEnvs={allEnvs} targets={historyTargets} env={!detailEnv ? [filterEnv, setFilterEnv] : undefined}
            target={[selectedTarget ?? "all", value => router.replace(deploymentHistoryHref(selectedId, selectedEnv, value === "all" ? undefined : value, selectedAttempt), { scroll: false })]} result={[currentResult, setFilterResult]} />
        </CardContent>
        <CardContent>
          {refreshing ? <SkeletonRegion label={t.deployments.loading}><SkeletonRows /></SkeletonRegion>
            : visibleDeployments.length === 0 ? <EmptyState icon={<History />} title={t.deployments.noDeployments} description={t.deployments.emptyHint} /> : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.deployments.appName}</TableHead><TableHead>{t.deployments.envName}</TableHead>
                  <TableHead>{t.deployments.target}</TableHead><TableHead>{t.targets.state}</TableHead>
                  <TableHead>{d.runtimeOrigin}</TableHead><TableHead>{t.deployments.checkedAt}</TableHead>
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
                        {row.stateRaw && <span className="text-xs text-muted-foreground">{row.originFailureCode ? message(row.originFailureCode) : row.stateRaw}</span>}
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
      </Card>}

      <ManualSourcesDialog open={sourcesDialog.open} onOpenChange={value => setSourcesDialog(previous => ({ ...previous, open: value }))}
        sources={codeSources} apps={apps} canWrite={canWrite} locale={locale} focus={sourcesDialog.focus} startCreate={sourcesDialog.create === true}
        onChanged={async () => {
          const [nextSources, nextApps] = await Promise.all([request<CodeSourceItem[]>("code-sources"), request<DeployAppItem[]>("apps")]);
          setCodeSources(nextSources); setApps(nextApps);
          const selectable = nextSources.filter(source => isManualReleaseSource(source) && configuredAddress(source));
          setForm(previous => previous.codeSourceId || !selectable.length ? previous : { ...previous, codeSourceId: selectable[selectable.length - 1].codeSourceId });
          router.refresh();
        }} />
      <Dialog open={editor !== null} onOpenChange={(v) => { if (!v && !busy) closeEditor(); }}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {editor?.kind === "register" ? d.registerApp :
               editor?.kind === "manifest" ? t.apps.syncManifestTitle :
               editor?.kind === "secret" ? t.apps.secretFillTitle :
               editor?.kind === "overrides" ? t.apps.envOverridesTitle :
               editor?.kind === "deploy" ? t.deployments.deployTitle :
               editor?.kind === "remove-app" ? t.apps.removeTitle :
               editor?.kind === "display-name" ? t.apps.displayNameTitle :
               editor?.kind === "integration" ? t.integration.title :
               t.confirm.volumesTitle}
            </DialogTitle>
            <DialogDescription>
              {editor?.kind === "manifest" ? t.apps.syncManifestHint :
               editor?.kind === "secret" ? t.apps.secretFillHint :
               editor?.kind === "overrides" ? t.apps.envOverridesHint :
               editor?.kind === "deploy" ? d.chooseTargetHint :
               editor?.kind === "remove-app" ? t.apps.removeHint :
               editor?.kind === "display-name" ? t.apps.displayNameHint :
               editor?.kind === "integration" ? t.integration.description :
               editor?.kind === "confirm-volumes" ? (editor.volumes?.length ? t.confirm.volumesDescription : t.confirm.volumesGeneric) :
               repositoryMode ? d.repositoryImportHint : d.importHint}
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
            {editor?.kind === "confirm-volumes" && (
              <ul className="list-disc rounded-md border bg-muted/40 p-3 pl-8 text-sm">
                {editor.volumes?.map((item) => <li key={item}>{item}</li>)
                  || <li className="text-muted-foreground">—</li>}
              </ul>
            )}
            {syncedTip && editor?.kind === "deploy" && <Alert><AlertDescription>{d.syncedDeployPending}</AlertDescription></Alert>}
            {syncedReadFailed && editor?.kind === "deploy" && <Alert><AlertDescription>{d.syncedReadFailed}</AlertDescription></Alert>}
            {syncedDigestMismatch && editor?.kind === "deploy" && <Alert variant="destructive"><AlertDescription role="alert">{d.syncedDigestMismatch}</AlertDescription></Alert>}
            {environmentObsolete && <Alert><AlertDescription role="alert">{d.environmentObsolete}</AlertDescription></Alert>}
            {syncedDeclarationChanged && !environmentObsolete && editor?.kind === "deploy" && <Alert><AlertDescription role="alert">{d.syncedDeclarationChanged}</AlertDescription></Alert>}
            {editor?.kind === "display-name" && (<>
              <p className="text-sm">{t.apps.displayName}: <strong>{editor.app.displayName}</strong> <span className="text-muted-foreground">· {
                editor.app.displayNameSource === "override" ? t.apps.displayNameSourceOverride
                  : editor.app.displayNameSource === "manifest" ? t.apps.displayNameSourceManifest : t.apps.displayNameSourceName}</span></p>
              <div className="space-y-1"><Label htmlFor="dn-input">{t.apps.displayName}</Label>
                <Input id="dn-input" value={form.displayName} maxLength={256} disabled={busy} onChange={e => setForm({ ...form, displayName: e.target.value })} /></div>
              {editor.app.displayNameSource === "override" && <div className="space-y-2">
                <p className="text-xs text-muted-foreground">{t.apps.displayNameResetHint}</p>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(async () => {
                  await request("apps/" + editor.app.appId + "/display-name", "PATCH", { displayName: null });
                  await reloadApps(); setEditor(null); setNotice(t.confirm.done); router.refresh();
                })}>{t.apps.displayNameReset}</Button>
              </div>}
            </>)}
            {editor?.kind === "register" && (<>
              <div className="flex flex-wrap gap-2" role="group" aria-label={d.sourceTitle}>
                <Button type="button" size="sm" disabled={busy} aria-pressed={repositoryMode} variant={repositoryMode ? "default" : "outline"} onClick={() => { setSourceMode("repository"); setError(null); setErrorItems(null); }}>{d.fromRepository}</Button>
                <Button type="button" size="sm" disabled={busy} aria-pressed={!repositoryMode} variant={!repositoryMode ? "default" : "outline"} onClick={() => { setSourceMode("manual"); setRepoPreview(null); setError(null); setErrorItems(null); }}>{d.fromGitOrImage}</Button>
              </div>
              {repositoryMode ? <>
                {repoLoadError ? <div className="space-y-2"><p role="alert">{message(repoLoadError)}</p>
                  <Button variant="outline" size="sm" onClick={() => { setRepoLoadError(null); setRetryRepositories(value => value + 1); }}>{t.common.refresh}</Button></div>
                : !repositories ? <SkeletonRegion label={t.common.working}><SkeletonRows rows={2} /></SkeletonRegion>
                : repositories.length === 0 ? <div className="space-y-2 text-sm">
                  <p>{d.connectGuidance}</p>
                  <Button type="button" size="sm" variant="outline" asChild><Link href={repositoriesHref} onClick={leaveForOnboarding}>{d.connectAndReturn}</Link></Button>
                </div>
                : <div className="space-y-1"><div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="a-repo">{d.managedRepository}</Label>
                    <Button type="button" variant="link" size="sm" className="h-auto p-0" asChild>
                      <Link href={repositoriesHref} onClick={leaveForOnboarding}>{d.manageRepositoriesAndReturn}</Link>
                    </Button>
                  </div>
                    <Select value={repoId} disabled={busy} onValueChange={value => { setRepoId(value); setBranch(""); setBranches(null); setBranchLoadError(null); setRepoPreview(null); setError(null); setErrorItems(null); }}>
                      <SelectTrigger id="a-repo" className="max-w-full"><SelectValue placeholder={d.managedRepository} /></SelectTrigger>
                      <SelectContent>{repositories.map(repository => <SelectItem key={repository.id} value={repository.id}>{managedRepositoryLabel(repository)}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>}
                {selectedRepository && (branchLoadError ? <div className="space-y-2"><p role="alert">{message(branchLoadError)}</p><Button variant="outline" size="sm" onClick={() => { setBranchLoadError(null); setRetryBranches(value => value + 1); }}>{t.common.refresh}</Button></div>
                : !branches ? <SkeletonRegion label={t.common.working}><SkeletonRows rows={1} /></SkeletonRegion>
                : branches.length === 0 ? <p className="text-sm text-muted-foreground">{d.noBranch}</p> : <div className="space-y-1"><Label htmlFor="a-branch">{d.branch}</Label>
                  <Select value={branch} disabled={busy} onValueChange={value => { setBranch(value); setRepoPreview(null); setError(null); setErrorItems(null); }}>
                    <SelectTrigger id="a-branch" className="max-w-full"><SelectValue placeholder={d.branch} /></SelectTrigger>
                    <SelectContent>{branches.map(name => <SelectItem key={name} value={name}>{name}</SelectItem>)}</SelectContent>
                  </Select></div>)}
                {restoredSelection?.repositoryId === repoId && restoredSelection.branch === branch &&
                  <p role="status" aria-live="polite" className="text-sm text-muted-foreground">{d.registerDraftRestored}</p>}
                {repoPreview && <div className="space-y-2 rounded-md border p-3 text-sm">
                  <dl className="grid gap-3 sm:grid-cols-2">
                    <div><dt className="text-xs text-muted-foreground">{t.deployments.appName}</dt><dd className="break-all font-medium">{String(repoPreview.manifest.displayName ?? repoPreview.manifest.name ?? "")}</dd></div>
                    <div><dt className="text-xs text-muted-foreground">{d.branch}</dt><dd className="break-all">{branch}</dd></div>
                    {selectedRepository && <div className="sm:col-span-2"><dt className="text-xs text-muted-foreground">{d.managedRepository}</dt><dd className="break-all">{managedRepositoryLabel(selectedRepository)}</dd></div>}
                    <div><dt className="text-xs text-muted-foreground">{d.domains}</dt><dd>
                      {repoDomains.length ? <ul className="space-y-1">{repoDomains.map(([env, domains]) => <li key={env} className="break-all"><strong>{env}</strong> · {domains.join(", ") || d.none}</li>)}</ul> : d.none}
                    </dd></div>
                    <div><dt className="text-xs text-muted-foreground">{d.necessary}</dt><dd className="break-all">{repoConfig.join(", ") || d.emptyConfig}</dd></div>
                  </dl>
                  <details>
                    <summary className="cursor-pointer text-xs text-primary">{d.declarationDetails}</summary>
                    <p className="my-2 break-all font-mono text-xs">SHA: {repoPreview.commitSha}</p>
                    <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all text-xs">{repoPreview.manifestYaml ?? JSON.stringify(repoPreview.manifest, null, 2)}</pre>
                  </details>
                  {repoPreview.domainConflicts.length > 0 && <Alert variant="destructive"><AlertDescription>{t.apps.previewConflicts}
                    <ul className="list-disc pl-5 text-xs">{repoPreview.domainConflicts.map(item => <li key={item}>{item}</li>)}</ul>
                  </AlertDescription></Alert>}
                </div>}
              </> : <>
              {!selectableSources.length && <Alert><AlertDescription>{d.sourceMissing}</AlertDescription></Alert>}
              <div className="space-y-1"><div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="a-source">{d.sourceTitle}</Label>
                <span className="flex gap-3 text-sm">
                  <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setSourcesDialog({ open: true })}>{d.manageSources}</Button>
                  <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => setSourcesDialog({ open: true, create: true })}>{d.sourceNew}</Button>
                </span>
              </div>
                <Select value={form.codeSourceId} disabled={busy} onValueChange={codeSourceId => setForm({ ...form, codeSourceId })}>
                  <SelectTrigger id="a-source"><SelectValue placeholder={t.apps.selectCodeSource} /></SelectTrigger>
                  <SelectContent>{selectableSources.map(source => <SelectItem key={source.codeSourceId} value={source.codeSourceId}>{source.name}</SelectItem>)}</SelectContent>
                </Select>
                {sourceRow && <p className="break-all text-xs text-muted-foreground">{configuredAddress(sourceRow)}</p>}
              </div>
              <div className="space-y-1"><Label htmlFor="manifest-file">{d.upload}</Label>
                <Input id="manifest-file" type="file" accept=".yaml,.yml,application/yaml" disabled={busy} onChange={e => void importManifest(e.target.files?.[0], "manifestYaml")} />
              </div>
              <div className="space-y-1"><Label htmlFor="a-manifest">{t.apps.manifestYaml}</Label>
                <Textarea id="a-manifest" rows={8} disabled={busy} className="font-mono text-xs" value={form.manifestYaml}
                  onChange={e => { setPreview(null); setForm({ ...form, manifestYaml: e.target.value }); }} />
              </div>
              {preview && (
                preview.ok
                  ? <Alert><AlertDescription>{t.apps.previewOk}</AlertDescription></Alert>
                  : <Alert variant="destructive"><AlertDescription>
                      {t.apps.previewConflicts}
                      <ul className="list-disc pl-5 text-xs">{preview.conflicts.map((item) => <li key={item}>{item}</li>)}</ul>
                    </AlertDescription></Alert>
              )}
              </>}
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
                <Select value={form.envName} disabled={busy} onValueChange={envName => { setAccess(undefined); setRetryAccess(value => value + 1); setForm({ ...form, envName, targetId: previousTarget(editor.app, envName) }); }}>
                  <SelectTrigger id="d-env"><SelectValue /></SelectTrigger>
                  <SelectContent>{deploymentEnvironments(editor.app).map(env => <SelectItem key={env} value={env}>{env}</SelectItem>)}</SelectContent>
                </Select></div>
              <div className="space-y-1"><Label htmlFor="d-target">{t.deployments.target}</Label>
                <Select value={form.targetId} disabled={busy} onValueChange={(value) => { setAccess(undefined); setForm({ ...form, targetId: value }); }}>
                  <SelectTrigger id="d-target"><SelectValue placeholder={t.deployments.selectTarget} /></SelectTrigger>
                  <SelectContent>
                    {readyTargets.map(target => <SelectItem key={target.targetId} value={target.targetId}>{target.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                {readyTargets.length === 0 && <p className="text-sm text-muted-foreground">{d.noUsableTarget}</p>}
              </div>
              {targetId && pull?.state !== "not-managed" && <div className="flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
                {pull === undefined ? <span className="text-muted-foreground">{t.common.working}</span>
                  : pull === null ? <Button size="sm" variant="outline" onClick={() => { setAccess(undefined); setRetryAccess(value => value + 1); }}><RefreshCw />{d.retryPullCheck}</Button>
                  : <><span>{d.pullAccess} · {targetName(targetId)}</span>
                    <Badge variant={canPull ? "secondary" : "outline"}>{d.pullStates[pull.state]}</Badge>
                    {!canPull && canWrite && pull.repositoryId && ["missing", "pending", "revoked"].includes(pull.state)
                      ? <Button size="sm" variant="outline" disabled={busy} onClick={() => run(grantSelectedTarget)}>{d.grantPull}</Button>
                      : !canPull && <span className="text-muted-foreground">{d.pullBlocked}</span>}
                    {!canPull && <Button variant="ghost" size="icon" aria-label={t.common.refresh} title={t.common.refresh} onClick={() => { setAccess(undefined); setRetryAccess(value => value + 1); }}><RefreshCw /></Button>}
                  </>}
              </div>}
              {/* Declaration conflicts are NOT repository-specific: a manual Git / image source has no branch pre-check
                  block, so the reload entry must be rendered here for every source kind. */}
              {declarationConflict && stalePreview && !deployRepository && <div role="alert" className="space-y-2 text-sm">
                <p>{d.declarationConflictNeedsReload}</p>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(recoverOriginConflict)}>{d.reloadDeclaration}</Button>
              </div>}
              {deployRepository && (tip?.failed
                ? <div role="alert" className="flex items-center gap-2 text-sm text-destructive">{t.errors.FAILED}
                    <Button type="button" variant="ghost" size="icon" aria-label={t.common.refresh} onClick={() => setRetryPrecheck(value => value + 1)}><RefreshCw /></Button></div>
                : stalePreview && !tip?.tip
                ? <div role="alert" className="space-y-2 text-sm">
                    <p>{declarationConflict ? d.declarationConflictNeedsReload : d.stalePreviewNeedsRecheck}</p>
                    {declarationConflict
                      ? <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => run(recoverOriginConflict)}>{d.reloadDeclaration}</Button>
                      : <Button type="button" variant="outline" size="sm" disabled={busy} onClick={requestRecheck}>{d.recheckPreview}</Button>}
                  </div>
                : tip === undefined
                ? <p className="text-xs text-muted-foreground">{t.common.working}</p>
                : <div className="space-y-1 rounded-md border p-3 text-sm" aria-live="polite">
                  <p><span className="text-muted-foreground">{d.tipCommit}</span> <span className="font-mono text-xs">{tip.tip?.slice(0, 12)}</span>
                    <span className="mx-2 text-muted-foreground">·</span>
                    <span className="text-muted-foreground">{d.lastHealthyCommit}</span> {!form.targetId
                      ? <span className="text-muted-foreground">{d.selectTargetFirst}</span>
                      : targetHealth?.kind === "healthy"
                        ? <span className="font-mono text-xs">{runningRevision!.slice(0, 12)}</span>
                        : <span className="text-muted-foreground">{healthLabel(targetHealth?.kind)}</span>}</p>
                  {declarationChanged ? <p className="text-amber-600">{d.declarationChanged}</p>
                    : tip.tip && runningRevision && tip.tip === runningRevision ? <p className="text-muted-foreground">{d.sameAsLastHealthy}</p> : null}
                </div>)}
              <dl className="grid gap-3 rounded-md border p-3 text-sm sm:grid-cols-2">
                <div className="min-w-0"><dt className="text-muted-foreground">{d.actualSource}</dt><dd className="break-all">{releaseSummary?.address}</dd></div>
                {releaseSummary?.branch && <div><dt className="text-muted-foreground">{d.branch}</dt><dd>{releaseSummary.branch}</dd></div>}
                <div className="min-w-0"><dt className="text-muted-foreground">{d.domains}</dt><dd className="break-all">{deployDomains.join(", ") || (originKey && !currentOrigin ? t.common.working : d.none)}</dd>
                  {currentOrigin?.error && <div className="mt-1 flex items-center gap-2">
                    <p role="alert" className="text-xs text-destructive">{message(currentOrigin.error)}</p>
                    {currentOrigin.error === "DEPLOY_CONFIGURATION_CHANGED"
                      ? <Button type="button" variant="ghost" size="icon" aria-label={d.reloadDeclaration} title={d.reloadDeclaration} disabled={busy} onClick={() => run(recoverOriginConflict)}><RefreshCw /></Button>
                      : <Button type="button" variant="ghost" size="icon" aria-label={t.common.refresh} onClick={() => setRetryOriginPreview(value => value + 1)}><RefreshCw /></Button>}
                  </div>}
                  <p className="mt-1 text-xs text-muted-foreground">{d.domainsHint}</p>
                </div>
                {currentOrigin?.origin && <div className="min-w-0"><dt className="text-muted-foreground">{d.deploymentOrigin}</dt>
                  <dd className="break-all">{currentOrigin.origin}</dd></div>}
                <div><dt className="text-muted-foreground">{d.necessary}</dt><dd>
                  {envValues.length ? <ul>{envValues.map(([key, entry]) => <li key={key} className="break-all">{key} <span className="text-xs text-muted-foreground">· {entry.kind}{(entry.kind === "ref" || entry.kind === "secret" && entry.required !== false || entry.kind === "value" && entry.required) ? " *" : ""}</span></li>)}</ul> : d.emptyConfig}
                  {envValues.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{d.secretConfigHint}</p>}
                </dd></div>
              </dl>
            </>)}
            {editor?.kind === "integration" && (
              integration === null ? <p className="text-sm text-muted-foreground">{t.common.working}</p> :
              integration.length === 0 ? <p className="text-sm text-muted-foreground">{t.integration.noIntegration}</p> : (
                <div className="space-y-3">
                  {integration.map((row) => {
                    const domains = approvalDomains(row);
                    return <section key={row.envName} aria-label={row.envName} className="space-y-2 rounded-md border p-3 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant="secondary">{row.envName}</Badge>
                        <Badge variant={row.state === "approved" ? "default" : row.state === "rejected" ? "destructive" : "secondary"}>
                          {row.state === "approved" ? t.integration.stateApproved : row.state === "rejected" ? t.integration.stateRejected : t.integration.statePending}
                        </Badge>
                        {row.approvedAt && <span className="text-xs text-muted-foreground">{t.integration.approvedBy}: {row.approvedBy || "—"} · {date(row.approvedAt)}</span>}
                        {row.approvalDeploymentId && <span className="font-mono text-xs">#{row.approvalDeploymentId} · {row.deployedDigest?.slice(0, 12)}</span>}
                      </div>
                      {domains.added.length > 0 && (
                        <p className="text-xs text-amber-600">
                          {t.integration.pendingDomainsAdded}: {domains.added.join(", ")}
                        </p>
                      )}
                      <div className="grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
                        <p>{t.integration.domainsApproved}: {domains.approved.join(", ") || d.none}</p>
                        <p>{t.integration.declaredDomains}: {domains.declared.join(", ") || d.none}</p>
                      </div>
                      {canApprove && row.state === "pending" && row.approvalDeploymentId && (
                        <div className="flex gap-2">
                          <Button size="sm" disabled={busy} onClick={() => approve(row, true)}>{t.integration.approve}</Button>
                          <Button size="sm" disabled={busy} variant="outline" onClick={() => approve(row, false)}>{t.integration.reject}</Button>
                        </div>
                      )}
                    </section>;
                  })}
                </div>
              )
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={closeEditor}>{t.common.cancel}</Button>
            {editor?.kind === "register" && (
              <Button variant="outline" disabled={busy || (repositoryMode ? !selectedRepository || !branch || !branches?.includes(branch) : !form.manifestYaml)} onClick={() => run(async () => { if (repositoryMode) await previewRepository(); else await runPreview(); })}>{repositoryMode ? d.readDeclaration : t.apps.preview}</Button>
            )}
            {editor?.kind !== "integration" && editor?.kind !== "confirm-volumes" && (
              <Button disabled={busy || stalePreview ||
                (editor?.kind === "register" && (repositoryMode ? !repoPreview || !!repoPreview.domainConflicts.length : !form.codeSourceId || !form.manifestYaml)) ||
                (editor?.kind === "manifest" && !form.manifestText) ||
                (editor?.kind === "secret" && (!form.envName || !form.key || !form.value)) ||
                (editor?.kind === "overrides" && (!form.envName || !form.overridesText)) ||
                (editor?.kind === "display-name" && form.displayName.trim() === editor.app.displayName) ||
                (editor?.kind === "deploy" && (!form.envName || environmentObsolete || !form.targetId || !canPull || !currentOrigin?.domains || !!currentOrigin.error || (!!deployRepository && (!tip?.tip || !tip.digest || !!tip.failed))))}
                onClick={submit}>
                {busy && <Loader2 className="size-4 animate-spin" />}
                {editor?.kind === "deploy" ? (declarationChanged ? d.syncAndDeploy : t.deployments.trigger) : editor?.kind === "register" ? d.confirmRegistration : editor?.kind === "remove-app" ? t.apps.remove : t.common.confirm}
              </Button>
            )}
            {editor?.kind === "confirm-volumes" && (
              <Button disabled={busy || stalePreview} onClick={submit}>
                {busy && <Loader2 className="size-4 animate-spin" />}{t.common.proceed}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function DeliveryFilters({ t, allEnvs, targets, env, target, result, appSearch, appSelect }: {
  t: typeof en.deployUi;
  allEnvs: string[];
  targets: [string, string][];
  env?: [string, (value: string) => void];
  target: [string, (value: string) => void];
  result: [string, (value: string) => void];
  appSearch?: { query: string; setQuery: (value: string) => void };
  appSelect?: { apps: DeployAppItem[]; value: string; set: (value: string) => void };
}) {
  const d = t.delivery;
  function filter(label: string, all: string, selection: [string, (value: string) => void], choices: [string, string][]) {
    return <Select value={selection[0]} onValueChange={selection[1]}>
      <SelectTrigger aria-label={label} className="h-9 w-full sm:w-40"><SelectValue /></SelectTrigger>
      <SelectContent><SelectItem value="all">{all}</SelectItem>{choices.map(([key, name]) => <SelectItem key={key} value={key}>{name}</SelectItem>)}</SelectContent>
    </Select>;
  }
  return <div className="flex flex-wrap gap-2">
    {appSearch && <Input aria-label={d.search} placeholder={d.search} className="w-full sm:w-48" value={appSearch.query} onChange={e => appSearch.setQuery(e.target.value)} />}
    {appSelect && filter(t.deployments.appName, t.deployments.allApps, [appSelect.value, appSelect.set], appSelect.apps.map(app => [app.appId, app.displayName]))}
    {env && filter(t.deployments.envName, d.allEnvironments, env, allEnvs.map(env => [env, env]))}
    {filter(t.deployments.target, d.allTargets, target, targets)}
    {filter(d.result, d.allResults, result, [["pending", d.pending], ["healthy", t.attempts.healthy], ["failed", t.attempts.failed], ["cancelled", t.attempts.cancelled], ["unknown", t.attempts.unknown], ...(appSearch ? [["none", d.noRun] as [string, string]] : [])])}
  </div>;
}
