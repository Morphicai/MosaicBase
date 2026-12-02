import { matches } from "@mosaic-base/permission";
import { core, CoreError } from "./core";

export interface SecretGroupItem { groupId: string; name: string; description: string | null; createdAt: string; }
export interface SecretEnvironmentItem { name: string; label: string | null; inUse: boolean; }
export interface SecretItem {
  ref: string; groupName: string; keyName: string; label: string | null; note: string | null;
  envs: { env: string; version: number; updatedAt: string }[];
  owner: { type: string; id: string } | null;
  usages: { ownerType: string; ownerId: string; ownerName?: string | null; field: string; env: string }[];
  createdAt: string; updatedAt: string;
}
export type SecretOwnerRef = { type: string; id: string };
export type SecretBindingView = {
  bindingId: string; ownerType: string; ownerId: string; field: string; env: string; ref: string;
  groupName: string; keyName: string; label: string | null; version: number | null; owner: SecretOwnerRef | null; updatedAt: string;
};
export type SecretBindingOption = { ref: string; groupName: string; keyName: string; label: string | null; version: number };
export type SecretSelectionInput = { ref: string } | { value: string; group: string; key: string; label?: string };

const slug = "[a-z][a-z0-9-]{0,62}";
const keyName = "[A-Za-z][A-Za-z0-9_]{0,63}";
const ownerId = "[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}";
const routes: [string, string][] = [
  ["GET", "secrets/bindings"],
  ["GET", "secrets/bindings/options"],
  ["PUT", "secrets/bindings"],
  ["DELETE", `secrets/bindings/${slug}/${ownerId}/${keyName}/${slug}`],
  ["POST", `secrets/groups/${slug}/secrets/${keyName}/promote`],
  ["PATCH", `secrets/groups/${slug}/secrets/${keyName}`],
  ["GET", "secrets/environments"],
  ["POST", "secrets/environments"],
  ["PATCH", `secrets/environments/${slug}`],
  ["DELETE", `secrets/environments/${slug}`],
  ["GET", "secrets/groups"],
  ["POST", "secrets/groups"],
  ["DELETE", `secrets/groups/${slug}`],
  ["GET", `secrets/groups/${slug}/secrets`],
  ["POST", `secrets/groups/${slug}/secrets`],
  ["GET", `secrets/groups/${slug}/secrets/${keyName}`],
  ["DELETE", `secrets/groups/${slug}/secrets/${keyName}`],
  ["POST", `secrets/groups/${slug}/secrets/${keyName}/values`],
  ["POST", `secrets/groups/${slug}/secrets/${keyName}/rotate`],
];

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CoreError("validation", 400);
  return value as Record<string, unknown>;
}
function pick(value: unknown, fields: readonly string[]) {
  const source = record(value);
  return Object.fromEntries(fields.filter((key) => source[key] !== undefined).map((key) => [key, source[key]]));
}

/** 管理端工作区数据:只取元数据,Core 本就无明文出口,这里再收窄一次。 */
export async function secretsWorkspace(token: string) {
  const [groups, environments] = await Promise.all([
    core<SecretGroupItem[]>("system/secrets/groups", token),
    core<SecretEnvironmentItem[]>("system/secrets/environments", token),
  ]);
  if (!Array.isArray(groups) || !Array.isArray(environments)) throw new CoreError("unavailable");
  return {
    groups: groups.map((g) => pick(g, ["groupId", "name", "description", "createdAt"]) as unknown as SecretGroupItem),
    environments: environments.map((env) => pick(env, ["name", "label", "inUse"]) as unknown as SecretEnvironmentItem),
  };
}

export async function secretGroupSecrets(token: string, group: string) {
  const list = await core<SecretItem[]>(`system/secrets/groups/${group}/secrets`, token);
  if (!Array.isArray(list)) throw new CoreError("unavailable");
  return list.map((s) => pick(s, ["ref", "groupName", "keyName", "label", "note", "envs", "owner", "usages", "createdAt", "updatedAt"]) as unknown as SecretItem);
}

/** BFF 处理:路由白名单 + 权限 + origin + 字段收窄。值只进不出。 */
export async function secretsManagement(request: Request, route: string, user: { perms: string[] }, token: string, origin: string) {
  if (!routes.some(([method, pattern]) => request.method === method && new RegExp(`^${pattern}$`).test(route)))
    throw new CoreError("notFound", 404);
  const read = request.method === "GET";
  const isRotate = request.method === "POST" && route.endsWith("/rotate");
  // 通用绑定：绑定权限与读取权限分离；资源自身的配置权限由 Core 按 owner 类型再核一次。
  const isBinding = route.startsWith("secrets/bindings");
  const required = isBinding ? "platform:secrets:bind" : read ? "platform:secrets:read" : isRotate ? "platform:secrets:rotate" : "platform:secrets:write";
  if (!user.perms.some((held) => matches(held, required))) throw new CoreError("forbidden", 403);
  if (!read && request.headers.get("origin") !== origin) throw new CoreError("forbidden", 403);
  let body: Record<string, unknown> | undefined;
  if (!read) {
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > 16384 || (raw && !request.headers.get("content-type")?.includes("application/json")))
      throw new CoreError("validation", 400);
    let input: Record<string, unknown>;
    try { input = raw ? record(JSON.parse(raw)) : {}; } catch { throw new CoreError("validation", 400); }
    if (route === "secrets/bindings") body = pick(input, ["ownerType", "ownerId", "field", "env", "ref", "value", "group", "key", "label", "groups"]);
    else if (route === "secrets/environments") body = pick(input, ["name", "label"]);
    else if (route.startsWith("secrets/environments/")) body = request.method === "PATCH" ? pick(input, ["label"]) : undefined;
    else if (route === "secrets/groups") body = pick(input, ["name", "description"]);
    else if (/^secrets\/groups\/[^/]+\/secrets$/.test(route)) body = pick(input, ["keyName", "note", "label"]);
    else if (request.method === "PATCH" && /^secrets\/groups\/[^/]+\/secrets\/[^/]+$/.test(route)) body = pick(input, ["label", "note"]);
    else body = pick(input, ["env", "value"]);
  }
  // 选项与绑定清单的过滤条件走查询串（Core 路由只接受白名单字段）。
  const query = read && isBinding ? allowedBindingQuery(new URL(request.url).searchParams) : "";
  const result = await core(`system/${route}${query}`, token, request.method, body);
  return Response.json({ code: 200, data: result ?? null });
}

const BINDING_QUERY_FIELDS = ["ownerType", "ownerId", "field", "env", "groups"];
function allowedBindingQuery(params: URLSearchParams): string {
  const query = new URLSearchParams();
  for (const key of BINDING_QUERY_FIELDS) for (const value of params.getAll(key)) if (value.length <= 128) query.append(key, value);
  const text = query.toString();
  return text ? `?${text}` : "";
}
