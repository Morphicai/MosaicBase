import type { CodeSourceItem, DeployAppItem, DeploymentRow, DeployTargetItem, IntegrationRow } from "./deploy-management";
import type { ApplicationDeclaration } from "./service-workspace-contract";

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

export const usableTarget = (target: DeployTargetItem) => target.state === "active" && target.lastProbeOk;
export const applicationDeploymentHref = (appId: string, env?: string) => "/deployments?" + new URLSearchParams({ app: appId, ...(env ? { env } : {}) });
export function deploymentHistoryHref(app?: string, env?: string, target?: string, attempt?: string) {
  return "/deployments?" + new URLSearchParams({
    view: "history", ...(app ? { app } : {}), ...(env ? { env } : {}),
    ...(target ? { target } : {}), ...(attempt ? { attempt } : {}),
  });
}
export const applicationServiceHref = (key: string) => "/services?" + new URLSearchParams({ app: key });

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
