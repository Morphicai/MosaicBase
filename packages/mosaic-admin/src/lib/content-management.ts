import { core, CoreError } from "./core";
import { matches } from "@mosaic-base/permission";
import { contentModelsEnabled } from "./content-models";
import { CONTENT_MODEL_ACTIVATE, CONTENT_MODEL_DEFINE, CONTENT_MODEL_GRANT, CONTENT_MODELS_CORE_ROUTE } from "./content-models-contract";

const MODEL_KEY = "[a-z][a-z0-9-]{1,58}[a-z0-9]";
const APP_KEY = "[a-z][a-z0-9-]{0,49}";
const RECORD_KEY = "(?:_singleton|[a-z0-9](?:[a-z0-9.-]{0,98}[a-z0-9])?)";
const SCOPE = `(?:site|app/${APP_KEY})`;
const MODEL = `${SCOPE}/models/${MODEL_KEY}`;
const SITE_MODEL = `site/models/${MODEL_KEY}`;
const SYSTEM_MODEL = `system/models/_${MODEL_KEY}`;

/** 只转发 Core 内容管理面已有的路由；路径形状对不上的请求不离开 Admin。 */
const readPath = new RegExp(`^(?:menus|scopes|${SCOPE}/models|${MODEL}|${SCOPE}/grants|${MODEL}/records(?:/${RECORD_KEY})?)$`);
const writeRoutes: Record<string, RegExp[]> = {
  POST: [new RegExp(`^${SCOPE}/models$`), new RegExp(`^${MODEL}$`), new RegExp(`^${MODEL}/(?:activate|deactivate)$`), new RegExp(`^${MODEL}/records$`), new RegExp(`^${SYSTEM_MODEL}/activate$`)],
  PUT: [new RegExp(`^${MODEL}/candidate$`), new RegExp(`^${MODEL}/access$`), new RegExp(`^${SCOPE}/grants$`), new RegExp(`^${MODEL}/records/${RECORD_KEY}$`), new RegExp(`^${SYSTEM_MODEL}/candidate$`)],
  PATCH: [new RegExp(`^${MODEL}/records/${RECORD_KEY}/visibility$`)],
  DELETE: [new RegExp(`^${SCOPE}/grants/[0-9]{1,20}$`), new RegExp(`^${MODEL}/records/${RECORD_KEY}$`)],
};

/**
 * 与 Core 站内管理路由上的平台码守卫一一对应，Admin 不比 Core 更宽。
 * 列出和查看站内模型的读取路由在 Core 侧由可见性判定（内容读写权限或任一内容模型权限都可见），这里不加码。
 * 应用作用域的定义/启用只认内容授权，记录读写随模型的授权方式变化，这两类交给 Core 判定。
 * 键是「方法 路径」：同一路径的读取与写入可以要求不同的权限码。
 */
const platformGuards: [RegExp, string][] = [
  [new RegExp(`^(?:POST site/models|PUT ${SITE_MODEL}/candidate)$`), CONTENT_MODEL_DEFINE],
  [new RegExp(`^PUT ${SYSTEM_MODEL}/candidate$`), CONTENT_MODEL_DEFINE],
  [new RegExp(`^POST ${SYSTEM_MODEL}/activate$`), CONTENT_MODEL_ACTIVATE],
  [new RegExp(`^\\w+ ${SITE_MODEL}/(?:activate|deactivate|access)$`), CONTENT_MODEL_ACTIVATE],
  [new RegExp(`^\\w+ site/grants(?:$|\/[0-9]{1,20}$)`), CONTENT_MODEL_GRANT],
];

const QUERY_KEYS = new Set(["locale", "cursor", "limit", "state", "modelKey"]);
/** 列表筛选用扁平查询参数，字段键就是参数名；这里只放行形状像字段键的参数，是否可筛选由 Core 判定。 */
const FILTER_KEY = /^[a-z][A-Za-z0-9]{0,39}$/;

export async function contentManagement(request: Request, route: string, user: { perms: string[] }, token: string, origin: string): Promise<Response> {
  if (!contentModelsEnabled()) throw new CoreError("notFound", 404);
  const method = request.method;
  const read = method === "GET";
  const allowed = read ? readPath.test(route) : writeRoutes[method]?.some(pattern => pattern.test(route));
  if (!allowed) throw new CoreError("notFound", 404);

  const guard = platformGuards.find(([pattern]) => pattern.test(`${method} ${route}`));
  if (guard && !user.perms.includes("*") && !user.perms.some(held => matches(held, guard[1]))) throw new CoreError("forbidden", 403);
  if (!read && request.headers.get("origin") !== origin) throw new CoreError("forbidden", 403);

  let body: Record<string, unknown> | undefined;
  if (!read) {
    if (!request.headers.get("content-type")?.includes("application/json")) throw new CoreError("validation", 400);
    const raw = await request.text();
    if (new TextEncoder().encode(raw).byteLength > 262144) throw new CoreError("validation", 400);
    let parsed: unknown;
    try { parsed = JSON.parse(raw); } catch { throw new CoreError("validation", 400); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new CoreError("validation", 400);
    body = parsed as Record<string, unknown>;
  }

  const query = new URL(request.url).searchParams;
  const forwarded = new URLSearchParams();
  for (const [key, value] of query) {
    if (forwarded.has(key) || value.length > 2048) continue;
    if (QUERY_KEYS.has(key) || FILTER_KEY.test(key)) forwarded.set(key, value);
  }

  try {
    const result = await core(`${CONTENT_MODELS_CORE_ROUTE}/${route}${forwarded.size ? "?" + forwarded.toString() : ""}`, token, method, body, 30_000);
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    throw relayed(error);
  }
}

/**
 * Core 用 failureCode、字段错误和 details 说明失败原因，文案在顶层 `error`。
 * 通用错误映射只留下「请求未通过校验」；这里把稳定失败码、字段错误和 Core 的原因补回去，界面才能区分
 * 「修订已前移，请重新加载」和「字段不合法」。
 */
function relayed(error: unknown): unknown {
  if (!(error instanceof CoreError) || !error.details) return error;
  const failureCode = error.details.failureCode;
  if (typeof failureCode !== "string" || !/^CONTENT_[A-Z_]{1,80}$/.test(failureCode)) return error;
  const { fields, details, error: message } = error.details;
  const relay = new CoreError(error.kind, error.status);
  relay.failureCode = failureCode;
  const reason = typeof message === "string" ? message : error.message;
  if (reason && reason !== error.kind) relay.message = reason.slice(0, 500);
  const extra: Record<string, unknown> = { ...(fields && typeof fields === "object" ? { fields } : {}), ...(details && typeof details === "object" ? { details } : {}) };
  if (Object.keys(extra).length > 0) relay.details = extra;
  return relay;
}
