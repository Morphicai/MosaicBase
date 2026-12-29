import type { CodeSourceItem, DeployAppItem, DeploymentRow, DeployTargetItem, IntegrationRow } from "./deploy-management";
import type { ApplicationDeclaration } from "./service-workspace-contract";
import type { ServiceEntry } from "./service-management";

export function configuredAddress(source: CodeSourceItem | undefined) {
  return typeof source?.config.releaseAddress === "string" ? source.config.releaseAddress : null;
}

export function isManualReleaseSource(source: CodeSourceItem) {
  return source.kind === "git-url" || source.kind === "git-deploykey" || source.kind === "image";
}

export function applicationSourceLabel(app: DeployAppItem, source?: CodeSourceItem) {
  const { address, branch } = applicationSource(app);
  const name = source && isManualReleaseSource(source) ? source.name : null;
  return { name, location: [source?.repository ? managedRepositoryLabel(source.repository) : address, branch].filter(Boolean).join(" · "), address };
}

export function managedRepositoryLabel(repository: { path: string; connectionName?: string }) {
  return [repository.connectionName, repository.path].filter(Boolean).join(" / ");
}

export const repositoryRegistrationHref = (id: string) => "/deployments?" + new URLSearchParams({ register: id });

/** The former release sources page only guides into the manual source mode of application registration. */
export function releaseSourcesRedirect(query: Record<string, string | string[] | undefined>) {
  if (query.view === "connections") return "/repositories";
  const params = new URLSearchParams({ register: "manual", sources: "1" });
  if (query.add === "1") params.set("add", "1");
  const source = typeof query.source === "string" ? query.source : "";
  if (/^[1-9][0-9]{0,18}$/.test(source)) params.set("source", source);
  return "/deployments?" + params.toString();
}

/** Only an in-app path may be used as a return address. */
export function safeReturnTo(value: string | string[] | undefined) {
  return typeof value === "string" && /^\/(?!\/)[^\\\s]*$/.test(value) ? value : undefined;
}

const REGISTER_DRAFT_KEY = "mosaic-register-draft";
export type RegisterDraft = { repositoryId: string; branch?: string };
// Only the non-sensitive repository choice is kept; the declaration must be read again after returning.
export function readRegisterDraft(storage: { getItem(key: string): string | null }, now = Date.now()): RegisterDraft | null {
  try {
    const value = JSON.parse(storage.getItem(REGISTER_DRAFT_KEY) ?? "null") as { repositoryId?: unknown; branch?: unknown; at?: unknown } | null;
    if (!value || typeof value.repositoryId !== "string" || !/^[a-f0-9-]{36}$/.test(value.repositoryId)) return null;
    if (typeof value.at !== "number" || now - value.at > 3_600_000) return null;
    return { repositoryId: value.repositoryId, ...(typeof value.branch === "string" ? { branch: value.branch } : {}) };
  } catch { return null; }
}
export function saveRegisterDraft(draft: RegisterDraft, storage: { setItem(key: string, value: string): void }) {
  try { storage.setItem(REGISTER_DRAFT_KEY, JSON.stringify({ ...draft, at: Date.now() })); } catch { /* Without storage the selection is simply made again. */ }
}
export function clearRegisterDraft(storage: { removeItem(key: string): void }) {
  try { storage.removeItem(REGISTER_DRAFT_KEY); } catch { /* Nothing to clear. */ }
}

/**
 * Resolve which repository + branch the registration dialog should restore.
 * An explicit entry (`?register=<id>`) is a fresh navigation intent and ALWAYS wins over a stale draft:
 * a draft for repository A may not replace, or lend its branch to, an explicit entry for repository B.
 * The branch is only ever restored together with the repository it belonged to, so if the draft repository
 * is no longer accessible the branch is discarded rather than inherited by whichever repository is selected next.
 */
export function resolveRegisterEntry(entry: { explicitRepository?: string; draft: RegisterDraft | null }) {
  const draft = entry.draft;
  if (entry.explicitRepository) {
    // Explicit entry: ignore the draft entirely (both its repository and its branch).
    return { repositoryId: entry.explicitRepository, branch: undefined, restoredDraft: false, discardedDraft: draft !== null };
  }
  if (!draft) return { repositoryId: undefined, branch: undefined, restoredDraft: false, discardedDraft: false };
  return { repositoryId: draft.repositoryId, branch: draft.branch, restoredDraft: true, discardedDraft: false };
}

/**
 * The last-healthy label must not claim "no deployment record" when the Target does have records
 * that simply never reached a healthy attempt (failed / unknown / stopped). Those are different facts.
 */
export function targetHealthState(history: { attemptPhase: string }[], lastHealthy: { sourceRevision: string | null } | undefined) {
  if (lastHealthy?.sourceRevision) return { kind: "healthy" as const, sourceRevision: lastHealthy.sourceRevision };
  // A healthy record whose SHA was never stored is still a healthy record: it must not be reported as "never healthy".
  if (lastHealthy) return { kind: "healthy-unrecorded" as const, sourceRevision: null };
  if (!history.length) return { kind: "none" as const, sourceRevision: null };
  return { kind: "unhealthy" as const, sourceRevision: null };
}

export function applicationSource(app: Pick<DeployAppItem, "manifest" | "repoRef">) {
  const service = Array.isArray(app.manifest.services) ? app.manifest.services[0] : undefined;
  const source = service?.source;
  const image = source?.type === "image";
  const address = image && typeof source.image === "string" ? source.image : typeof source?.url === "string" ? source.url : app.repoRef;
  return {
    image,
    address: address.replace(/^(https?:\/\/)[^/\s]+@/i, "$1").replace(/([?#]).*$/, ""),
    branch: !image ? (typeof source?.branch === "string" ? source.branch : "main") : null,
  };
}

export function repositoryLink(address: string): string | null {
  try {
    const url = new URL(address);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash) {
      url.pathname = url.pathname.replace(/\.git$/, "");
      return url.href;
    }
  } catch {
    /* SCP addresses are parsed below. */
  }
  const ssh = /^(?:ssh:\/\/[A-Za-z0-9_-]+@([A-Za-z0-9.-]+)(?::\d+)?\/|[A-Za-z0-9_-]+@([A-Za-z0-9.-]+):)([A-Za-z0-9_./-]+)$/.exec(address);
  return ssh ? `https://${ssh[1] ?? ssh[2]}/${ssh[3].replace(/\.git$/, "")}` : null;
}

export function applicationEnvironments(app: DeployAppItem): string[] {
  const domains = app.manifest.domains;
  return domains && typeof domains === "object" && !Array.isArray(domains) ? Object.keys(domains) : [];
}

export function environmentDeployments(appId: string, env: string, rows: DeploymentRow[]) {
  const history = rows.filter(row => row.appId === appId && row.envName === env);
  // The Core history is ordered by descending deployment ID.
  return { latest: history[0], verified: history.find(row => row.attemptPhase === "healthy"), history };
}

/**
 * History for one application in one environment on ONE selected Target.
 * The Target is part of the identity: a deployment on another Target never describes this one.
 * `lastHealthy` is the most recent healthy attempt in history, not a claim about what runs right now —
 * the runtime may have been stopped or changed since, so callers must label it as the last healthy commit.
 */
export function targetDeployments(appId: string, env: string, targetId: string, rows: DeploymentRow[]) {
  const history = rows.filter(row => row.appId === appId && row.envName === env && row.targetId === targetId);
  return { latest: history[0], lastHealthy: history.find(row => row.attemptPhase === "healthy"), history };
}

export const usableTarget = (target: DeployTargetItem) => target.state === "active" && target.lastProbeOk;
export const applicationDeploymentHref = (appId: string, env?: string) => "/deployments?" + new URLSearchParams({ app: appId, ...(env ? { env } : {}) });
export function deploymentHistoryHref(app?: string, env?: string, target?: string, attempt?: string) {
  return "/deployments?" + new URLSearchParams({
    view: "history", ...(app ? { app } : {}), ...(env ? { env } : {}),
    ...(target ? { target } : {}), ...(attempt ? { attempt } : {}),
  });
}
export const applicationServiceHref = (key: string) => "/services?" + new URLSearchParams({ app: key });

export function approvedPortalPageLinks(origin: string | undefined, services: Pick<ServiceEntry, "enabled" | "entryType" | "declarationOwnerId" | "pathPattern" | "portalVisibility">[]) {
  const links: Record<number, string[]> = {};
  if (!origin) return links;
  let base: URL;
  try { base = new URL(origin); } catch { return links; }
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.pathname !== "/" || base.search || base.hash) return links;
  for (const { enabled, entryType, declarationOwnerId, pathPattern, portalVisibility } of services) {
    if (enabled !== true || entryType !== "zone" || portalVisibility === "mapped-only" || declarationOwnerId == null || !pathPattern) continue;
    const path = pathPattern.endsWith("/*") ? pathPattern.slice(0, -2) || "/" : pathPattern;
    if (path !== "/" && !/^\/[a-z0-9._~-]+(?:\/[a-z0-9._~-]+)*\/?$/i.test(path)) continue;
    if (path.split("/").some(segment => segment === "." || segment === "..")) continue;
    const href = new URL(path, base).href;
    const owned = links[declarationOwnerId] ??= [];
    if (!owned.includes(href)) owned.push(href);
  }
  return links;
}

export function approvalDomains(row: IntegrationRow) {
  function forEnvironment(domains: Record<string, string[]>) {
    const value = Object.hasOwn(domains, row.envName) ? domains[row.envName] : undefined;
    return Array.isArray(value) ? value : [];
  }
  return {
    approved: forEnvironment(row.domainsApproved),
    declared: forEnvironment(row.declaredDomains),
    added: row.pendingReason?.domainsAdded ?? [],
  };
}

export function summarizeApplication(app: DeployAppItem, rows: DeploymentRow[], filters: { env?: string; target?: string }, matchesResult: (row?: DeploymentRow) => boolean) {
  const history = rows.filter(row => row.appId === app.appId);
  const configured = filters.target ? [] : applicationEnvironments(app);
  const scopedHistory = history.filter(row => !filters.target || row.targetId === filters.target);
  const environments = new Set([...configured, ...scopedHistory.map(row => row.envName)]);
  const matched = [...environments].flatMap(env => {
    if (filters.env && filters.env !== env) return [];
    const { latest, verified } = environmentDeployments(app.appId, env, scopedHistory);
    return matchesResult(latest) ? [{ env, latest, verified }] : [];
  });
  const latestIds = new Set(matched.map(item => item.latest?.deploymentId));
  return matched.length ? { latest: scopedHistory.find(row => latestIds.has(row.deploymentId)), environments: matched } : null;
}

export function environmentAttention(latest: DeploymentRow | undefined, target: DeployTargetItem | undefined, connection: ApplicationDeclaration | undefined) {
  return {
    releaseFailed: latest?.attemptPhase === "failed" || latest?.attemptPhase === "legacy" && latest.state === "failed",
    releaseUnconfirmed: latest?.attemptPhase === "unknown",
    targetIssue: latest && (!target || target.state === "disabled" ? "unavailable" : !target.lastProbeOk ? "probe" : undefined),
    integrationIssue: connection?.state === "active" ? undefined : connection,
  } as const;
}

export function targetApplications(targetId: string, apps: DeployAppItem[], deployments: DeploymentRow[]) {
  const byEnv = new Map<string, DeploymentRow>();
  for (const row of deployments) {
    if (row.targetId !== targetId) continue;
    const key = JSON.stringify([row.appId, row.envName]);
    if (!byEnv.has(key)) byEnv.set(key, row);
  }
  return [...byEnv.values()].map(row => ({ row, name: apps.find(app => app.appId === row.appId)?.name ?? null }));
}
