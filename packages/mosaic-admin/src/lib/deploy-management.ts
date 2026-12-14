import { matches } from "@mosaic-base/permission";
import { core, CoreError } from "./core";

// ── 公开投影类型(凭据只出引用句柄,明文永不出 BFF) ─────────────────
export type DeployTargetState = "active" | "disabled";
export type DeployState = "healthy" | "unhealthy" | "stopped" | "sleeping" | "failed" | "unknown";
const attemptPhases = ["legacy", "submitting", "queued", "building", "verifying", "healthy", "failed", "cancelled", "unknown"] as const;
type AttemptPhase = (typeof attemptPhases)[number];
export type CodeSourceKind = "git-url" | "git-deploykey" | "managed-git" | "image" | "github-app" | "gitlab" | "forge";

export interface DeployTargetItem {
  targetId: string;
  name: string;
  driverKey: string;
  baseUrl: string;
  credentialRef: string;
  capabilities: Record<string, unknown> | null;
  driverConfig: Record<string, unknown> | null;
  state: DeployTargetState;
  cloudLabeled: boolean;
  lastProbeAt: string | null;
  lastProbeOk: boolean;
  createdAt: string;
}
export interface CodeSourceItem {
  codeSourceId: string;
  name: string;
  kind: CodeSourceKind;
  repository?: { id: string; path: string; connectionName?: string };
  config: Record<string, unknown>;
  credentialRef: string | null;
  createdAt: string;
}
export interface RepositoryPullAccess {
  state: "not-managed" | "missing" | "busy" | "pending" | "registered" | "verified" | "revoke-pending" | "revoked";
  repositoryId?: string;
}
export interface DeployAppItem {
  appId: string;
  name: string;
  displayName: string;
  displayNameSource: "override" | "manifest" | "name";
  codeSourceId: string;
  repoRef: string;
  manifest: Record<string, unknown>;
  manifestDigest: string;
  serviceScope: string | null;
  hasDeployKey: boolean;
  deployKeyPublic: string | null;
  envOverrides: Record<string, Record<string, string>> | null;
  createdAt: string;
}
export interface DeploymentRow {
  deploymentId: string;
  appId: string;
  targetId: string;
  envName: string;
  supplierAppId: string | null;
  supplierDeploymentRef: string | null;
  attemptPhase: AttemptPhase;
  isPending: boolean;
  sourceRevision: string | null;
  manifestDigest: string | null;
  supplierConsoleUrl: string | null;
  failureSummary: FailureSummary | null;
  resolvedUrl: string | null;
  privateOriginUrl?: string | null;
  originFailureCode?: string | null;
  state: DeployState;
  stateRaw: string | null;
  checkedAt: string | null;
  isStale: boolean;
  isDeploying: boolean;
  startedBy: string | null;
  createdAt: string;
}
export interface IntegrationRow {
  appId: string;
  envName: string;
  state: "pending" | "approved" | "rejected";
  approvalDeploymentId: string | null;
  domainsApproved: Record<string, string[]>;
  declaredDomains: Record<string, string[]>;
  pendingReason: { domainsAdded?: string[] } | null;
  deployedDigest: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
}
export interface FailureSummary {
  stage?: string;
  tail: string[];
  fetchedAt: string;
}
export interface DeployTriggerResult {
  deployment: DeploymentRow;
  fresh: boolean;
  alert: string | null;
  failureSummary: FailureSummary | null;
  integration: IntegrationRow;
}
export interface DeployRefreshResult {
  deployment: DeploymentRow;
  fresh: boolean;
  alert: string | null;
}
export interface ProbeSummaryItem {
  targetId: string;
  name: string;
  ok: boolean;
  reason?: string;
}
export interface HealthDeploymentItem {
  deploymentId: string;
  appName: string;
  envName: string;
  state: DeployState;
  stateRaw: string | null;
  checkedAt: string | null;
  isStale: boolean;
  isDeploying: boolean;
  resolvedUrl: string | null;
}
export interface HealthTargetItem {
  targetId: string;
  name: string;
  driverKey: string;
  baseUrl: string;
  state: DeployTargetState;
  lastProbeAt: string | null;
  lastProbeOk: boolean;
  deployments: HealthDeploymentItem[];
}
export interface HealthOverview {
  targets: HealthTargetItem[];
  generatedAt: string;
}

const id = "[1-9][0-9]{0,18}";
const nameRe = /^[a-z0-9][a-z0-9-]{0,62}$/;
const codeSourceKinds: CodeSourceKind[] = ["git-url", "git-deploykey", "managed-git", "image", "github-app", "gitlab", "forge"];
const deployStates: DeployState[] = ["healthy", "unhealthy", "stopped", "sleeping", "failed", "unknown"];

const routes: [string, string][] = [
  ["GET", "deploy/targets"],
  ["POST", "deploy/targets"],
  ["POST", `deploy/targets/${id}/rotate-token`],
  ["POST", `deploy/targets/${id}/probe`],
  ["POST", `deploy/targets/${id}/disable`],
  ["POST", `deploy/targets/${id}/enable`],
  ["DELETE", `deploy/targets/${id}`],
  ["PATCH", `deploy/targets/${id}`],
  ["PATCH", `deploy/code-sources/${id}`],
  ["GET", "deploy/code-sources"],
  ["POST", "deploy/code-sources"],
  ["POST", "deploy/code-sources/deploy-keys"],
  ["DELETE", `deploy/code-sources/${id}`],
  ["GET", "deploy/apps"],
  ["POST", "deploy/apps/preview"],
  ["POST", "deploy/apps"],
  ["POST", "deploy/apps/from-repository"],
  ["POST", "deploy/apps/from-repository/preview"],
  ["GET", `deploy/apps/${id}/pull-access`],
  ["PUT", `deploy/apps/${id}/manifest`],
  ["POST", `deploy/apps/${id}/manifest/sync`],
  ["PATCH", `deploy/apps/${id}/display-name`],
  ["POST", `deploy/apps/${id}/env-overrides`],
  ["POST", `deploy/apps/${id}/secret-env`],
  ["DELETE", `deploy/apps/${id}`],
  ["POST", `deploy/apps/${id}/origin-preview`],
  ["POST", `deploy/apps/${id}/deploy`],
  ["GET", "deploy/deployments"],
  ["POST", `deploy/deployments/${id}/refresh`],
  ["GET", `deploy/apps/${id}/integration`],
  ["POST", `deploy/apps/${id}/integration/approve`],
  ["POST", `deploy/apps/${id}/integration/reject`],
  ["GET", "deploy/health/overview"],
  ["POST", "deploy/health/probe"],
];

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CoreError("validation", 400);
  return value as Record<string, unknown>;
}
function pick(value: unknown, fields: readonly string[]) {
  const source = record(value);
  return Object.fromEntries(fields.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
}
function stringField(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new CoreError("validation", 400);
  return value.trim();
}
function optionalString(value: unknown, max: number) {
  if (value === undefined || value === null || value === "") return undefined;
  return stringField(value, max);
}
function nameField(value: unknown) {
  const name = stringField(value, 64);
  if (!nameRe.test(name)) throw new CoreError("validation", 400);
  return name;
}
function environmentField(value: unknown) {
  const env = stringField(value, 64);
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(env)) throw new CoreError("validation", 400);
  return env;
}
function boolField(value: unknown) {
  if (typeof value !== "boolean") throw new CoreError("validation", 400);
  return value;
}
function scalarRecord(value: unknown, maxKeys: number) {
  const source = record(value);
  const keys = Object.keys(source);
  if (keys.length > maxKeys) throw new CoreError("validation", 400);
  for (const key of keys) {
    const item = source[key];
    if (typeof item === "string" ? item.length > 8192 : typeof item !== "number" && typeof item !== "boolean")
      throw new CoreError("validation", 400);
    if (typeof key !== "string" || !key || key.length > 128) throw new CoreError("validation", 400);
  }
  return source;
}
function stringRecord(value: unknown, maxKeys: number) {
  const source = record(value);
  const keys = Object.keys(source);
  if (keys.length > maxKeys) throw new CoreError("validation", 400);
  for (const key of keys) {
    if (!key || key.length > 128 || typeof source[key] !== "string" || (source[key] as string).length > 8192)
      throw new CoreError("validation", 400);
  }
  return source as Record<string, string>;
}
function stringArray(value: unknown, max: number) {
  if (!Array.isArray(value) || value.length > max || value.some((item) => typeof item !== "string"))
    throw new CoreError("unavailable");
  return value as string[];
}

// ── 公开投影:字段白名单,credentialToken/私钥等写后即焚的值不出 BFF ──
function targetView(value: unknown): DeployTargetItem {
  const row = record(value);
  if (typeof row.targetId !== "string" && typeof row.targetId !== "number") throw new CoreError("unavailable");
  const state = row.state === "disabled" ? "disabled" : "active";
  return {
    targetId: String(row.targetId),
    name: typeof row.name === "string" ? row.name : "",
    driverKey: typeof row.driverKey === "string" ? row.driverKey : "",
    baseUrl: typeof row.baseUrl === "string" ? row.baseUrl : "",
    credentialRef: typeof row.credentialRef === "string" ? row.credentialRef : "",
    capabilities: row.capabilities && typeof row.capabilities === "object" && !Array.isArray(row.capabilities) ? (row.capabilities as Record<string, unknown>) : null,
    driverConfig: row.driverConfig && typeof row.driverConfig === "object" && !Array.isArray(row.driverConfig) ? (row.driverConfig as Record<string, unknown>) : null,
    state,
    cloudLabeled: row.cloudLabeled === true,
    lastProbeAt: typeof row.lastProbeAt === "string" ? row.lastProbeAt : null,
    lastProbeOk: row.lastProbeOk === true,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
  };
}
function codeSourceView(value: unknown): CodeSourceItem {
  const row = record(value);
  const kind = codeSourceKinds.includes(row.kind as CodeSourceKind) ? (row.kind as CodeSourceKind) : "git-url";
  const repository = row.repository as Partial<NonNullable<CodeSourceItem["repository"]>> | undefined;
  return {
    codeSourceId: String(row.codeSourceId ?? ""),
    name: typeof row.name === "string" ? row.name : "",
    kind,
    ...(kind === "managed-git" && typeof repository?.id === "string" && typeof repository.path === "string" ?
      { repository: { id: repository.id, path: repository.path,
        ...(typeof repository.connectionName === "string" ? { connectionName: repository.connectionName } : {}) } } : {}),
    config: row.config && typeof row.config === "object" && !Array.isArray(row.config) ? (row.config as Record<string, unknown>) : {},
    credentialRef: typeof row.credentialRef === "string" ? row.credentialRef : null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
  };
}
function appView(value: unknown): DeployAppItem {
  const row = record(value);
  const name = typeof row.name === "string" ? row.name : "";
  return {
    appId: String(row.appId ?? ""),
    name,
    displayName: typeof row.displayName === "string" ? row.displayName : name,
    displayNameSource: row.displayNameSource === "override" || row.displayNameSource === "manifest" ? row.displayNameSource : "name",
    codeSourceId: String(row.codeSourceId ?? ""),
    repoRef: typeof row.repoRef === "string" ? row.repoRef : "",
    manifest: row.manifest && typeof row.manifest === "object" && !Array.isArray(row.manifest) ? (row.manifest as Record<string, unknown>) : {},
    manifestDigest: typeof row.manifestDigest === "string" ? row.manifestDigest : "",
    serviceScope: typeof row.serviceScope === "string" ? row.serviceScope : null,
    hasDeployKey: row.hasDeployKey === true,
    deployKeyPublic: typeof row.deployKeyPublic === "string" ? row.deployKeyPublic : null,
    envOverrides: row.envOverrides && typeof row.envOverrides === "object" && !Array.isArray(row.envOverrides) ? (row.envOverrides as Record<string, Record<string, string>>) : null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
  };
}
function deploymentView(value: unknown): DeploymentRow {
  const row = record(value);
  const state = deployStates.includes(row.state as DeployState) ? (row.state as DeployState) : "unknown";
  return {
    deploymentId: String(row.deploymentId ?? ""),
    appId: String(row.appId ?? ""),
    targetId: String(row.targetId ?? ""),
    envName: typeof row.envName === "string" ? row.envName : "",
    supplierAppId: typeof row.supplierAppId === "string" ? row.supplierAppId : null,
    supplierDeploymentRef: typeof row.supplierDeploymentRef === "string" ? row.supplierDeploymentRef : null,
    attemptPhase: attemptPhases.includes(row.attemptPhase as AttemptPhase) ? row.attemptPhase as AttemptPhase : "legacy",
    isPending: row.isPending === true || row.isDeploying === true,
    sourceRevision: typeof row.sourceRevision === "string" ? row.sourceRevision : null,
    manifestDigest: typeof row.manifestDigest === "string" ? row.manifestDigest : null,
    supplierConsoleUrl: deployHttpUrl(row.supplierConsoleUrl),
    failureSummary: failureSummaryView(row.failureSummary),
    privateOriginUrl: deployHttpUrl(row.privateOriginUrl),
    originFailureCode: typeof row.originFailureCode === "string" && /^DEPLOYMENT_ORIGIN_[A-Z_]+$/.test(row.originFailureCode) ? row.originFailureCode : null,
    resolvedUrl: deployHttpUrl(row.resolvedUrl, true),
    state,
    stateRaw: typeof row.stateRaw === "string" ? row.stateRaw : null,
    checkedAt: typeof row.checkedAt === "string" ? row.checkedAt : null,
    isStale: row.isStale === true,
    isDeploying: row.isDeploying === true,
    startedBy: typeof row.startedBy === "string" ? row.startedBy : null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : "",
  };
}

function deployHttpUrl(value: unknown, allowHostname = false): string | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const withScheme = allowHostname && /^[a-z0-9.-]+(?::\d+)?$/i.test(value) ? `http://${value}` : value;
    const url = new URL(withScheme);
    return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}
function integrationView(value: unknown): IntegrationRow {
  const row = record(value);
  const state = row.state === "approved" ? "approved" : row.state === "rejected" ? "rejected" : "pending";
  const pending = row.pendingReason && typeof row.pendingReason === "object" && !Array.isArray(row.pendingReason)
    ? (row.pendingReason as Record<string, unknown>)
    : null;
  return {
    appId: String(row.appId ?? ""),
    envName: typeof row.envName === "string" ? row.envName : "",
    state,
    approvalDeploymentId: typeof row.approvalDeploymentId === "string" && new RegExp(`^${id}$`).test(row.approvalDeploymentId) ? row.approvalDeploymentId : null,
    domainsApproved: (row.domainsApproved && typeof row.domainsApproved === "object" ? row.domainsApproved : {}) as Record<string, string[]>,
    declaredDomains: (row.declaredDomains && typeof row.declaredDomains === "object" ? row.declaredDomains : {}) as Record<string, string[]>,
    pendingReason: pending
      ? {
          ...(Array.isArray(pending.domainsAdded) ? { domainsAdded: stringArray(pending.domainsAdded, 200) } : {}),
        }
      : null,
    deployedDigest: typeof row.deployedDigest === "string" ? row.deployedDigest : null,
    approvedBy: row.approvedBy == null ? null : String(row.approvedBy),
    approvedAt: typeof row.approvedAt === "string" ? row.approvedAt : null,
  };
}
function failureSummaryView(value: unknown): FailureSummary | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = record(value);
  return {
    ...(typeof row.stage === "string" ? { stage: row.stage } : {}),
    tail: stringArray(row.tail ?? [], 200),
    fetchedAt: typeof row.fetchedAt === "string" ? row.fetchedAt : "",
  };
}
function probeView(value: unknown): ProbeSummaryItem {
  const row = record(value);
  return {
    targetId: String(row.targetId ?? ""),
    name: typeof row.name === "string" ? row.name : "",
    ok: row.ok === true,
    ...(typeof row.reason === "string" ? { reason: row.reason } : {}),
  };
}
function healthView(value: unknown): HealthOverview {
  const row = record(value);
  if (!Array.isArray(row.targets)) throw new CoreError("unavailable");
  return {
    targets: row.targets.map((item) => {
      const target = record(item);
      return {
        targetId: String(target.targetId ?? ""),
        name: typeof target.name === "string" ? target.name : "",
        driverKey: typeof target.driverKey === "string" ? target.driverKey : "",
        baseUrl: typeof target.baseUrl === "string" ? target.baseUrl : "",
        state: target.state === "disabled" ? "disabled" : "active",
        lastProbeAt: typeof target.lastProbeAt === "string" ? target.lastProbeAt : null,
        lastProbeOk: target.lastProbeOk === true,
        deployments: (Array.isArray(target.deployments) ? target.deployments : []).map((deployment) => {
          const row2 = record(deployment);
          return {
            deploymentId: String(row2.deploymentId ?? ""),
            appName: typeof row2.appName === "string" ? row2.appName : "",
            envName: typeof row2.envName === "string" ? row2.envName : "",
            state: deployStates.includes(row2.state as DeployState) ? (row2.state as DeployState) : "unknown",
            stateRaw: typeof row2.stateRaw === "string" ? row2.stateRaw : null,
            checkedAt: typeof row2.checkedAt === "string" ? row2.checkedAt : null,
            isStale: row2.isStale === true,
            isDeploying: row2.isDeploying === true,
            resolvedUrl: deployHttpUrl(row2.resolvedUrl, true),
          };
        }),
      };
    }),
    generatedAt: typeof row.generatedAt === "string" ? row.generatedAt : "",
  };
}

/** 失败码归一:Core 的原始 msg 透传给 failureCode(允许 KEY:ARG 形态)。 */
const CODE_RE = /^[A-Z][A-Z0-9_]{2,100}(:[A-Za-z0-9_.:-]{1,64})?$/;
async function deployCall<T>(path: string, token: string, method = "GET", body?: unknown, timeoutMs?: number): Promise<T> {
  try {
    return await core<T>(path, token, method, body, timeoutMs);
  } catch (error) {
    if (error instanceof CoreError) {
      const raw = typeof error.message === "string" ? error.message : "";
      const reason = raw.startsWith("Service Error: ") ? raw.slice("Service Error: ".length).trim() : raw;
      if (!error.failureCode && CODE_RE.test(reason)) {
        error.failureCode = reason;
        error.message = reason;
      }
    }
    throw error;
  }
}

async function deployList<T>(path: string, token: string, view: (item: unknown) => T) {
  const data = await deployCall<unknown>(`system/deploy/${path}`, token);
  if (!Array.isArray(data)) throw new CoreError("unavailable");
  return data.map(view);
}

export async function deployTargetWorkspace(token: string) {
  const [targets, codeSources] = await Promise.all([
    deployList("targets", token, targetView),
    deployList("code-sources", token, codeSourceView),
  ]);
  return { targets, codeSources };
}

export async function deployHealthOverview(token: string) {
  return healthView(await deployCall<unknown>("system/deploy/health/overview", token));
}

export async function deployWorkspace(token: string) {
  const [workspace, apps, deployments] = await Promise.all([
    deployTargetWorkspace(token),
    deployList("apps", token, appView),
    deployList("deployments", token, deploymentView),
  ]);
  return { ...workspace, apps, deployments };
}

/** BFF 处理:路由白名单 + 权限 + origin + 字段收窄,再代理到 Core 部署控制面。 */
export async function deployManagement(request: Request, route: string, user: { perms: string[] }, token: string, origin: string) {
  if (!routes.some(([method, pattern]) => request.method === method && new RegExp(`^${pattern}$`).test(route)))
    throw new CoreError("notFound", 404);
  const read = request.method === "GET";
  const decision = /\/integration\/(?:approve|reject)$/.test(route);
  // Core resolves the application slug and enforces deploy:{env}:{app} for the trigger.
  const permission = read || route.endsWith("/deploy") || route.endsWith("/origin-preview") ? "platform:deploy:read" : decision ? "platform:deploy:approve" : "platform:deploy:write";
  if (!user.perms.some((held) => matches(held, permission)))
    throw new CoreError("forbidden", 403);
  if (!read && request.headers.get("origin") !== origin) throw new CoreError("forbidden", 403);
  let body: Record<string, unknown> | undefined;
  if (!read && request.method !== "DELETE") {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > 262144 || (raw && !request.headers.get("content-type")?.includes("application/json")))
      throw new CoreError("validation", 400);
    let input: Record<string, unknown>;
    try {
      input = raw ? record(JSON.parse(raw)) : {};
    } catch {
      throw new CoreError("validation", 400);
    }
    if (route === "deploy/targets")
      body = {
        name: nameField(input.name),
        driverKey: nameField(input.driverKey),
        baseUrl: stringField(input.baseUrl, 255),
        credentialToken: stringField(input.credentialToken, 4096),
        ...(input.driverConfig === undefined ? {} : { driverConfig: scalarRecord(input.driverConfig, 32) }),
        ...(input.cloudConfirmed === undefined ? {} : { cloudConfirmed: boolField(input.cloudConfirmed) }),
      };
    else if (route.endsWith("/rotate-token")) body = { credentialToken: stringField(input.credentialToken, 4096) };
    else if (request.method === "PATCH" && route.startsWith("deploy/targets/")) body = { name: nameField(input.name) };
    else if (request.method === "PATCH" && route.startsWith("deploy/code-sources/"))
      body = { ...(input.name === undefined ? {} : { name: nameField(input.name) }), ...(input.address === undefined ? {} : { address: stringField(input.address, 255) }) };
    else if (route.endsWith("/display-name"))
      body = { displayName: input.displayName === null ? null : stringField(input.displayName, 1024) };
    else if (route.endsWith("/manifest/sync")) {
      const expectedCommitSha = stringField(input.expectedCommitSha, 64);
      const expectedManifestDigest = stringField(input.expectedManifestDigest, 64);
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(expectedCommitSha) || !/^[a-f0-9]{64}$/.test(expectedManifestDigest))
        throw new CoreError("validation", 400);
      body = { expectedCommitSha, expectedManifestDigest };
    }
    else if (route === "deploy/code-sources") {
      const kind = stringField(input.kind, 32);
      if (!codeSourceKinds.includes(kind as CodeSourceKind) || kind === "managed-git") throw new CoreError("validation", 400);
      body = {
        name: nameField(input.name),
        kind,
        ...(input.config === undefined ? {} : { config: scalarRecord(input.config, 32) }),
        ...(input.credential === undefined ? {} : { credential: stringRecord(input.credential, 16) }),
      };
    } else if (route === "deploy/code-sources/deploy-keys") body = { label: nameField(input.label) };
    else if (route === "deploy/apps/preview" || route.endsWith("/manifest"))
      body = { manifestYaml: stringField(input.manifestYaml, 262144) };
    else if (route.startsWith("deploy/apps/from-repository")) {
      const repositoryId = stringField(input.repositoryId, 36);
      const branch = stringField(input.branch, 255);
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(repositoryId) || /[\s\x00-\x1f\x7f]/.test(branch))
        throw new CoreError("validation", 400);
      body = { repositoryId, branch };
      if (route === "deploy/apps/from-repository") {
        const expectedCommitSha = stringField(input.expectedCommitSha, 64);
        if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(expectedCommitSha)) throw new CoreError("validation", 400);
        body.expectedCommitSha = expectedCommitSha;
      }
    }
    else if (route === "deploy/apps")
      body = {
        codeSourceId: stringField(input.codeSourceId, 32),
        ...(input.repoRef === undefined ? {} : { repoRef: stringField(input.repoRef, 255) }),
        manifestYaml: stringField(input.manifestYaml, 262144),
        ...(input.serviceScope === undefined || input.serviceScope === "" ? {} : { serviceScope: nameField(input.serviceScope) }),
        ...(input.deployKeyRef === undefined || input.deployKeyRef === "" ? {} : { deployKeyRef: stringField(input.deployKeyRef, 128) }),
        ...(input.deployKeyPublic === undefined || input.deployKeyPublic === "" ? {} : { deployKeyPublic: stringField(input.deployKeyPublic, 8192) }),
      };
    else if (route.endsWith("/env-overrides"))
      body = { env: environmentField(input.env), overrides: stringRecord(input.overrides, 100) };
    else if (route.endsWith("/secret-env"))
      body = {
        envName: environmentField(input.envName),
        key: stringField(input.key, 64),
        value: stringField(input.value, 8192),
      };
    else if (route.endsWith("/origin-preview")) {
      body = { envName: environmentField(input.envName), targetId: stringField(input.targetId, 32) };
      // Bind the preview to the declaration the Admin dialog is showing. Core refuses another digest and echoes the
      // one it computed the preview for; the BFF forwards both sides unchanged.
      if (input.expectedManifestDigest !== undefined) {
        const digest = stringField(input.expectedManifestDigest, 64);
        if (!/^[a-f0-9]{64}$/.test(digest)) throw new CoreError("validation", 400);
        body.manifestDigest = digest;
      }
    }
    else if (route.endsWith("/deploy")) {
      const payload: Record<string, unknown> = { envName: environmentField(input.envName), targetId: stringField(input.targetId, 32) };
      if (input.confirmVolumesRemoved !== undefined) payload.confirmVolumesRemoved = boolField(input.confirmVolumesRemoved);
      if (input.manifestDigest !== undefined) {
        const digest = stringField(input.manifestDigest, 64);
        if (!/^[a-f0-9]{64}$/.test(digest)) throw new CoreError("validation", 400);
        payload.manifestDigest = digest;
      }
      if (input.expectedCommitSha !== undefined) {
        const sha = stringField(input.expectedCommitSha, 40);
        if (!/^[a-f0-9]{40}$/.test(sha)) throw new CoreError("validation", 400);
        payload.expectedCommitSha = sha;
      }
      if (input.clientCommandId !== undefined) {
        const commandId = stringField(input.clientCommandId, 36);
        if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(commandId)) throw new CoreError("validation", 400);
        payload.clientCommandId = commandId;
      }
      body = payload;
    } else if (decision) {
      const deploymentId = stringField(input.deploymentId, 19);
      if (!new RegExp(`^${id}$`).test(deploymentId)) throw new CoreError("validation", 400);
      body = { envName: environmentField(input.envName), deploymentId };
    }
    else body = {};
  }
  let path = "system/" + route;
  if (route.endsWith("/pull-access")) {
    const targetId = new URL(request.url).searchParams.get("targetId");
    if (!targetId || !new RegExp(`^${id}$`).test(targetId)) throw new CoreError("validation", 400);
    path += "?targetId=" + targetId;
  }
  if (route === "deploy/deployments") {
    const appId = new URL(request.url).searchParams.get("appId");
    if (appId) path += "?appId=" + encodeURIComponent(appId.slice(0, 32));
  }
  if (request.method === "DELETE" && route.startsWith("deploy/targets/")) {
    const teardown = new URL(request.url).searchParams.get("teardown");
    if (teardown === "1" || teardown === "true") path += "?teardown=1";
  }
  const result = await deployCall<unknown>(path, token, request.method, body, route.endsWith("/deploy") || route.endsWith("/probe") || route.endsWith("/test") || route.startsWith("deploy/apps/from-repository") ? 120000 : 20000);
  let output: unknown;
  const asList = (view: (item: unknown) => unknown) => {
    if (!Array.isArray(result)) throw new CoreError("unavailable");
    return result.map(view);
  };
  if (request.method === "GET" && route === "deploy/targets") output = asList(targetView);
  else if (request.method === "POST" && route === "deploy/targets") output = targetView(result);
  else if (request.method === "PATCH" && route.startsWith("deploy/targets/")) output = targetView(result);
  else if (route.endsWith("/rotate-token")) output = { rotated: true };
  else if (request.method === "POST" && route.endsWith("/probe") && route !== "deploy/health/probe") {
    const row = record(result);
    output = { ok: row.ok === true, ...(typeof row.reason === "string" ? { reason: row.reason } : {}) };
  } else if (route.endsWith("/disable") || route.endsWith("/enable")) output = targetView(result);
  else if (request.method === "GET" && route === "deploy/code-sources") output = asList(codeSourceView);
  else if ((request.method === "POST" && route === "deploy/code-sources") || (request.method === "PATCH" && route.startsWith("deploy/code-sources/")))
    output = codeSourceView(result);
  else if (route === "deploy/code-sources/deploy-keys") {
    const row = record(result);
    if (typeof row.publicKey !== "string") throw new CoreError("unavailable");
    output = {
      publicKey: row.publicKey,
      privateKeyRef: typeof row.privateKeyRef === "string" ? row.privateKeyRef : "",
    };
  } else if (request.method === "GET" && route === "deploy/apps") output = asList(appView);
  else if (route === "deploy/apps/preview" || route === "deploy/apps/from-repository/preview") {
    const row = record(result);
    output = {
      manifest: row.manifest && typeof row.manifest === "object" ? row.manifest : {},
      domainConflicts: stringArray(row.domainConflicts ?? [], 200),
      ...(typeof row.commitSha === "string" ? { commitSha: row.commitSha } : {}),
      ...(typeof row.manifestDigest === "string" ? { manifestDigest: row.manifestDigest } : {}),
      ...(route === "deploy/apps/from-repository/preview" && typeof row.manifestYaml === "string" ? { manifestYaml: row.manifestYaml } : {}),
    };
  } else if ((request.method === "POST" && (route === "deploy/apps" || route === "deploy/apps/from-repository")) || route.endsWith("/manifest")) output = appView(result);
  else if (route.endsWith("/display-name")) output = appView(result);
  else if (route.endsWith("/manifest/sync")) {
    const row = record(result);
    output = { appId: String(row.appId ?? ""), name: typeof row.name === "string" ? row.name : "",
      manifestDigest: typeof row.manifestDigest === "string" ? row.manifestDigest : "",
      commitSha: typeof row.commitSha === "string" ? row.commitSha : "" };
  } else if (route.endsWith("/pull-access")) {
    const row = record(result);
    output = { state: row.state, ...(typeof row.repositoryId === "string" ? { repositoryId: row.repositoryId } : {}) };
  }
  else if (route.endsWith("/env-overrides")) output = { updated: true };
  else if (route.endsWith("/secret-env")) output = { filled: true };
  else if (route.endsWith("/origin-preview")) {
    const row = record(result);
    output = { domains: stringArray(row.domains, 200), origin: deployHttpUrl(row.origin),
      ...(typeof row.manifestDigest === "string" ? { manifestDigest: row.manifestDigest } : {}) };
  }
  else if (route.endsWith("/deploy")) {
    const row = record(result);
    output = {
      deployment: deploymentView(row.deployment),
      fresh: row.fresh === true,
      alert: typeof row.alert === "string" ? row.alert : null,
      failureSummary: failureSummaryView(row.failureSummary),
      integration: integrationView(row.integration),
    };
  } else if (request.method === "GET" && route === "deploy/deployments") output = asList(deploymentView);
  else if (route.endsWith("/refresh")) {
    const row = record(result);
    output = {
      deployment: deploymentView(row.deployment),
      fresh: row.fresh === true,
      alert: typeof row.alert === "string" ? row.alert : null,
    };
  } else if (route.endsWith("/integration")) output = asList(integrationView);
  else if (route.endsWith("/approve") || route.endsWith("/reject")) output = integrationView(result);
  else if (route === "deploy/health/overview") output = healthView(result);
  else if (route === "deploy/health/probe") output = asList(probeView);
  else if (request.method === "DELETE") output = { removed: true };
  else output = pick(result, ["updated", "filled"]);
  return Response.json(output, { headers: { "Cache-Control": "no-store" } });
}
