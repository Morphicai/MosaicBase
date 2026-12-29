import type { SiteLanguages, AdminSelf, AdminUserCreateInput, AdminUserPage, AdminUserRow, AdminUserUpdateInput, ArticleDraft, ArticleInput, ContentCommand, ContentWriteResult, ArticlePage, CategoryInput, CategoryPage, CategoryRow, ClientUserDetail, ClientUserPage, MediaItem, MediaPage, PermCatalogEntry, ResolvedSiteConfig, RoleCreateInput, RolePage, RoleRow, RoleUpdateInput, SetupStatus } from "./contracts";
import { parseManagedSite, parseSiteImpact, parseSiteWrite } from "./site-management-contract";
import type { EditableExtensionValue, ExtensionInput } from "./content-models-contract";
import { isEditableContentText, type EditableContentText } from "./content-references";
export const SESSION_COOKIE = "mosaic_admin_session";
export const OAUTH_RETURN_COOKIE = "mosaic_oauth_return";
export const LOCALE_COOKIE = "mosaic_admin_locale";
export { ADMIN_THEME_KEY } from "./admin-theme";
export type LoginProtection = { challengeRequired: boolean; retryAfterSeconds: number };
export type CoreFailure = "unavailable" | "unauthenticated" | "recoveryRequired" | "forbidden" | "validation" | "invalidLogin" | "challengeRequired" | "loginRateLimited" | "disabledAccount" | "alreadyInstalled" | "notFound";
export class CoreError extends Error {
  failureCode?: string;
  operationId?: string;
  /** 结构化错误载荷(failureCode/确认清单等),由 API 层透传给前端错误响应。 */
  details?: Record<string, unknown>;
  constructor(public kind: CoreFailure, public status = 503, public backendCode?: number, public protection?: LoginProtection) { super(kind); }
}
export function publicOrigin() {
  const value = process.env.MOSAIC_ADMIN_PUBLIC_URL || (process.env.NODE_ENV !== "production" ? "http://localhost:8090" : "");
  try { const url = new URL(value); if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error(); return url.origin; }
  catch { throw new CoreError("unavailable"); }
}
export function readToken(headers: Headers) {
  const value = headers.get("cookie")?.split(";").map(v => v.trim()).find(v => v.startsWith(SESSION_COOKIE + "="));
  if (!value) return undefined;
  try { const token = decodeURIComponent(value.slice(SESSION_COOKIE.length + 1)); return /^[A-Za-z0-9_.-]{1,8192}$/.test(token) ? token : undefined; } catch { return undefined; }
}
const githubRepositoryFailures = new Set([
  "GITHUB_APP_FLOW_CANCELLED", "GITHUB_APP_FLOW_EXPIRED", "GITHUB_APP_FLOW_NOT_FOUND", "GITHUB_APP_FLOW_STATE_INVALID", "GITHUB_APP_CALLBACK_ADDRESS_CHANGED",
  "GITHUB_APP_FLOW_IN_PROGRESS", "GITHUB_APP_FLOW_UNCONFIRMED", "GITHUB_APP_INSTALLATION_INVALID", "GITHUB_APP_INSTALLATION_CHANGED",
  "GITHUB_APP_INSTALLATION_SCOPE_MISMATCH", "GITHUB_APP_PERMISSIONS_INSUFFICIENT", "GITHUB_APP_REVOKED",
  "GITHUB_APP_CREDENTIAL_SAVE_FAILED", "GITHUB_APP_CONNECTION_CONFLICT", "GITHUB_APP_INSTALLATION_FAILED",
  "GITHUB_APP_NOT_CREATED", "GITHUB_APP_CONVERSION_FAILED", "REPO_CONNECTION_NAME_TAKEN", "SETUP_CAPABILITY_UNSUPPORTED", "SETUP_RATE_LIMITED",
]);
export async function core<T>(path: string, token?: string, method = "GET", body?: unknown, timeoutMs = 15000): Promise<T> {
  const base = (process.env.MOSAIC_API_URL || "http://localhost:8084/api").replace(/\/$/, "");
  let response: Response;
  try {
    response = await fetch(base + "/" + path, { method, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: "Bearer " + token } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw new CoreError("unavailable"); }
  let value: { code?: number | string; data?: T; statusCode?: number; msg?: string | string[]; message?: string | string[] };
  try { value = await response.json(); } catch { throw new CoreError("unavailable"); }
  if (response.status === 401 || value.code === 401 || value.statusCode === 401) throw new CoreError("unauthenticated", 401);
  if (!response.ok && /^system\/deploy\/repositories\/(?:github\/flows(?:\/|$)|connections\/)/.test(path)) {
    const failure = [value.code, value.msg, value.message].find((code): code is string => typeof code === "string" && githubRepositoryFailures.has(code));
    if (failure) {
      const error = new CoreError(response.status === 403 ? "forbidden" : "validation", response.status);
      error.failureCode = failure;
      throw error;
    }
  }
  if (response.status === 403 || value.code === 403 || value.statusCode === 403) {
    const error = new CoreError("forbidden", 403);
    if (/^auth\/embed\/[a-z][a-z0-9-]{0,49}\/session$/.test(path) &&
      [value.code, value.msg, value.message].includes("APPLICATION_ESMAPP_APPROVAL_REQUIRED")) {
      error.failureCode = "APPLICATION_ESMAPP_APPROVAL_REQUIRED";
    }
    throw error;
  }
  if (!response.ok || value.code !== 200) {
    // 200006 限流在 begin/discover 路径也携带 protection(含 retryAfterSeconds),通用解析。
    const protection = parseLoginProtection(value.data);
    if (value.code === 200002) throw new CoreError("invalidLogin", 400, value.code, protection);
    if (value.code === 200005) throw new CoreError("challengeRequired", 400, value.code, protection);
    if (value.code === 200006) throw new CoreError("loginRateLimited", 429, value.code, protection);
    if (value.code === 200003) throw new CoreError("disabledAccount", 403);
    // 409 只有在安装接口上才表示「已初始化」；其它资源的 409（如 slug 冲突）要带着 Core 的原因往下走。
    if (response.status === 409 && path.startsWith("setup/")) throw new CoreError("alreadyInstalled", 409);
    if (path.startsWith("system/i18n/") || path.startsWith("system/storage") || path.startsWith("files/") || path === "article" ||
      path.startsWith("article/") || path.startsWith("system/messaging/") || path.startsWith("auth/control/admin-invitations") ||
      path === "auth/control/invitation-delivery") {
      const error = new CoreError(response.status >= 500 ? "unavailable" : "validation", response.status >= 400 ? response.status : 502, typeof value.code === "number" ? value.code : undefined);
      const detail = value.data && typeof value.data === "object" ? value.data as Record<string, unknown> : {};
      const reason = detail.failureCode ?? detail.code ?? (typeof value.code === "string" ? value.code : undefined) ?? value.msg ?? value.message;
      if (typeof reason === "string" && /^[A-Z][A-Z0-9_]{2,100}$/.test(reason)) { error.failureCode = reason; error.message = reason; }
      if (typeof detail.operationId === "string" && /^[a-f0-9-]{36}$/.test(detail.operationId)) error.operationId = detail.operationId;
      throw error;
    }
    if (response.status >= 500) throw new CoreError("unavailable");
    // 向下透传 Core 的实际错误 code/msg，便于前端按业务原因提示
    const err = new CoreError("validation", response.status >= 400 && response.status < 500 ? response.status : 400, typeof value.code === "number" ? value.code : undefined);
    const message = value.msg ?? value.message;
    err.message = typeof message === "string" ? message : Array.isArray(message) ? message.join("; ") : "请求未通过校验";
    // 结构化载荷透传:全局过滤器把 failureCode 与确认清单(grants/volumes/
    // errors 等)放在 data(或顶层),这里收进 details 供 API 错误响应携带。
    const extras: Record<string, unknown> = {};
    if (value.data && typeof value.data === "object") {
      for (const [k, v] of Object.entries(value.data as Record<string, unknown>)) {
        if (k !== "requestId" && k !== "protection") extras[k] = v;
      }
    }
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (!["code", "data", "statusCode", "msg", "message"].includes(k)) extras[k] = v;
    }
    if (Object.keys(extras).length > 0) err.details = extras;
    throw err;
  }
  // DELETE 或 204 No Content 时 data 可能合法为 null，视为成功
  if (value.data == null && value.code !== 200) throw new CoreError("unavailable");
  return value.data as T;
}
function parseLoginProtection(value: unknown): LoginProtection | undefined {
  const p = (value as { protection?: LoginProtection } | null)?.protection;
  if (!p || typeof p.challengeRequired !== "boolean" || !Number.isInteger(p.retryAfterSeconds) || p.retryAfterSeconds < 0 || p.retryAfterSeconds > 60) return undefined;
  return { challengeRequired: p.challengeRequired, retryAfterSeconds: p.retryAfterSeconds };
}
export async function setupStatus(): Promise<SetupStatus> {
  const status = await core<SetupStatus & { apiStatus: { status: string } }>("setup/status");
  if (!status.databaseStatus?.connected || status.apiStatus?.status !== "ok" || typeof status.isInitialized !== "boolean") throw new CoreError("unavailable");
  return { isInitialized: status.isInitialized, databaseStatus: { connected: true } };
}
export async function currentAdmin(token?: string): Promise<AdminSelf> {
  if (!token) throw new CoreError("unauthenticated", 401);
  const value = await core<AdminSelf>("user/me", token);
  if (!value?.id || typeof value.account !== "string" || !Array.isArray(value.perms)) throw new CoreError("unavailable");
  return { id: String(value.id), account: value.account, fullName: value.fullName || "", email: value.email || "", phoneNum: value.phoneNum || "", avatar: value.avatar || "", type: value.type, perms: value.perms.filter(p => typeof p === "string") };
}
export type AdminSessionState = { purpose: "normal" | "password-change"; expiresAt: number };
export async function adminSessionStatus(token?: string): Promise<AdminSessionState> {
  if (!token) throw new CoreError("unauthenticated", 401);
  const value = await core<AdminSessionState>("auth/admin/session", token);
  if (!value || !["normal", "password-change"].includes(value.purpose) || !Number.isSafeInteger(value.expiresAt)) throw new CoreError("unavailable");
  return { purpose: value.purpose, expiresAt: value.expiresAt };
}

// ── 管理域 SSO 登录(登录页公开面,只读展示名与跳转入口) ─────────────

export type AdminSsoMethod = { realmKey: string; connectionKey: string; name: string; icon: string; displayOrder: number };

/**
 * 登录页的管理域 SSO 方式。公开配置匿名可读;读不到(尚未配置、Core 暂不可用)
 * 时退回空列表——登录页保持纯密码登录,不因 SSO 缺席打不开。
 */
export async function adminSsoMethods(locale?: string): Promise<AdminSsoMethod[]> {
  try {
    const value = await core<{ methods?: AdminSsoMethod[] }>(`auth/admin/public-config${locale ? `?locale=${encodeURIComponent(locale)}` : ""}`);
    if (!Array.isArray(value?.methods)) return [];
    return value.methods.filter((m) => m && typeof m.realmKey === "string" && typeof m.connectionKey === "string" && typeof m.name === "string");
  } catch { return []; }
}
/** 按 id 取文章当前编辑版本（含 language / translationGroup / currentVersion）。 */
export async function articleDetail(token: string, id: string): Promise<ArticleDraft> {
  const d = await core<ArticleDraft & { currentVersion?: Partial<ArticleDraft> }>(`article/${id}`, token);
  const v = d.currentVersion || {};
  return {
    id: String(d.id), editRevision: Number(d.editRevision), versionId: Number((d as any).currentVersionId), publishedVersionId: (d as any).publishedVersionId ?? null,
    title: v.title ?? d.title ?? "",
    summary: v.summary ?? d.summary ?? "",
    content: v.content ?? d.content ?? "",
    coverImages: Array.isArray(v.coverImages) ? v.coverImages : (Array.isArray(d.coverImages) ? d.coverImages : []),
    slug: (v as any).publicationMeta?.slug ?? d.slug ?? "",
    categoryId: Number((v as any).publicationMeta?.categoryId ?? d.categoryId) || 0,
    language: d.language || v.language || "zh-CN",
    translationGroup: d.translationGroup,
    seoTitle: v.seoTitle ?? d.seoTitle,
    seoDescription: v.seoDescription ?? d.seoDescription,
    seoKeywords: v.seoKeywords ?? d.seoKeywords,
    extensions: v.extensions,
    metadataReferences: v.metadataReferences ?? d.metadataReferences,
    promotionKey: v.promotionKey,
    sortWeight: Number(v.sortWeight ?? d.sortWeight) || 0,
    status: d.status || "draft",
    scheduledAt: d.scheduledAt ?? null,
    updateDate: d.updateDate,
  };
}

/** 基线：站点配置读不到时退回中文 + 英文（PB-07 首版验证基线），不让编辑页因此打不开。 */
const BASELINE_LANGUAGES: SiteLanguages = { defaultLanguage: "en-US", enabledLanguages: ["en-US", "zh-CN"] };

/**
 * 站点的默认语言与启用语言。读公开站点接口（匿名可读），所以只有内容权限、
 * 没有 `platform:document:read` 的编辑者也能拿到——编辑页需要它，但不该因此给编辑者开配置权限。
 */
export async function siteLanguages(): Promise<SiteLanguages> {
  try {
    const d = await core<{ language?: string; enabledLanguages?: string[] }>("public/site");
    const enabled = Array.isArray(d.enabledLanguages) ? d.enabledLanguages.filter(l => typeof l === "string") : [];
    if (!enabled.length || typeof d.language !== "string") return BASELINE_LANGUAGES;
    return { defaultLanguage: d.language, enabledLanguages: enabled };
  } catch { return BASELINE_LANGUAGES; }
}

/**
 * 为已保存的文章创建另一种语言的译文草稿：同译文组、沿用 slug 与分类与封面，
 * 标题/摘要/正文复制原文作为翻译起点。SEO 字段不复制——中文的 SEO 标题挂在英文页面上比留空更糟，
 * 留空时由标题与摘要兜底。始终是草稿，不会自动发布。
 */
export async function articleCreateTranslation(token: string, id: string, language: string, commandId: string, sourceVersionId: number): Promise<ContentWriteResult> {
  return contentWrite(`article/${id}/translations`, token, "POST", { commandId, sourceVersionId, language });
}

/** 按译文组取同组文章（语言状态对照）。 */
export async function articleByGroup(token: string, group: string): Promise<ArticleDraft[]> {
  if (!group) return [];
  const q = new URLSearchParams({ translationGroup: group, pageSize: "20" });
  const data = await core<{ items: ArticleDraft[]; total: number }>(`article?${q}`, token);
  return Array.isArray(data.items) ? data.items : [];
}

/** 创建文章（当前版即草稿）。 */
export async function articleCreate(token: string, input: ArticleInput & { commandId: string }): Promise<ContentWriteResult> {
  return contentWrite("article", token, "POST", input);
}

/** 更新文章（按 id；部分字段）。 */
export async function articleUpdate(token: string, id: string, input: Partial<ArticleInput> & ContentCommand): Promise<ContentWriteResult> {
  return contentWrite(`article/${id}`, token, "PUT", input);
}

/** 发布文章。 */
export async function articlePublish(token: string, id: string, input: ContentCommand & { versionId: number }): Promise<ContentWriteResult> {
  return contentWrite(`article/${id}/publish`, token, "POST", input);
}

/** 撤下文章。 */
export async function articleArchive(token: string, id: string, input: ContentCommand): Promise<ContentWriteResult> {
  return contentWrite(`article/${id}/archive`, token, "POST", input);
}

export async function articleList(token: string, query: URLSearchParams): Promise<ArticlePage> {
  const forwarded = new URLSearchParams();
  for (const field of ["keyword", "status", "language", "categoryCode"]) { const value = query.get(field); if (value) forwarded.set(field, value.slice(0, 100)); }
  forwarded.set("page", String(Math.floor(Math.max(1, Math.min(100000, Number(query.get("page")) || 1)))));
  forwarded.set("pageSize", "10");
  const data = await core<{ items: { id: string; title?: string; slug: string; status: string; language: string; updateDate: string; currentVersion?: { title?: string }; translations?: { id: number | string; language: string; status: string }[] }[]; total: number; page: number; pageSize: number; totalPages: number }>("article?" + forwarded, token);
  if (!Array.isArray(data.items) || !Number.isFinite(data.total)) throw new CoreError("unavailable");
  return {
    total: data.total, page: data.page, pageSize: data.pageSize, totalPages: data.totalPages,
    items: data.items.map(v => ({ id: String(v.id), title: v.currentVersion?.title || v.title || "", slug: v.slug, status: v.status, language: v.language, updateDate: v.updateDate,
      translations: (v.translations || []).map(t => ({ id: String(t.id), language: t.language, status: t.status })) })),
  };
}

// ── 媒体（OSS / M3） ────────────────────────────────────────────────

function toMediaItem(value: unknown): MediaItem {
  if (!value || typeof value !== "object") throw new CoreError("unavailable");
  const row = value as Record<string, unknown>;
  if (!row.id || typeof row.fileKey !== "string" || !row.fileKey || typeof row.url !== "string" || typeof row.type !== "string" || !["public", "private"].includes(String(row.accessType)) || !Number.isFinite(Number(row.size))) throw new CoreError("unavailable");
  if (!["draft", "enabled", "draining", "disabled", null].includes(row.storageState as any) || !["unbound", "pending", "ready", "deleting"].includes(String(row.status)) || !["admin", "client", null].includes(row.ownerKind as any) || typeof row.userId !== "string") throw new CoreError("unavailable");
  return {
    id: String(row.id), fileKey: row.fileKey,
    fileName: typeof row.originalName === "string" && row.originalName ? row.originalName : row.fileKey,
    originalName: typeof row.originalName === "string" ? row.originalName : null,
    url: row.url, thumbnailUrl: typeof row.thumbnail_url === "string" && row.thumbnail_url ? row.thumbnail_url : undefined,
    thumbnailContentUrl: typeof row.thumbnailContentUrl === "string" && row.ownerKind === "admin" ? `/api/media/${encodeURIComponent(String(row.id))}/content?variant=thumbnail` : undefined,
    userId: row.userId, ownerKind: row.ownerKind as MediaItem["ownerKind"], status: row.status as MediaItem["status"], storageId: typeof row.storageId === "string" ? row.storageId : null, storageName: typeof row.storageName === "string" ? row.storageName : null, storageState: row.storageState as MediaItem["storageState"],
    size: Number(row.size), mimeType: row.type, accessType: row.accessType as "public" | "private",
    userAccount: typeof row.userAccount === "string" ? row.userAccount : "", createDate: typeof row.createDate === "string" ? row.createDate : undefined,
  };
}

/** 列表查询（含关键词 / 公开私有 / 分页）。 */
export async function mediaList(token: string, query: URLSearchParams): Promise<MediaPage> {
  const forwarded = new URLSearchParams();
  for (const k of ["keyword", "accessType", "page", "pageSize"]) {
    const v = query.get(k);
    if (v && !(k === "accessType" && v === "all")) forwarded.set(k, v.slice(0, 100));
  }
  forwarded.set("pageSize", forwarded.get("pageSize") || "12");
  const raw = await core<{ list: unknown[]; total: number; page: number; pageSize: number; totalPages: number }>(`files/list?${forwarded}`, token);
  if (!raw || !Array.isArray(raw.list) || ![raw.total, raw.page, raw.pageSize, raw.totalPages].every(Number.isFinite)) throw new CoreError("unavailable");
  return { items: raw.list.map(toMediaItem), total: raw.total, page: raw.page, pageSize: raw.pageSize, totalPages: raw.totalPages };
}

/** 上传（multipart/form-data）。 */
export async function mediaUpload(token: string, form: FormData): Promise<MediaItem> {
  const base = (process.env.MOSAIC_API_URL || "http://localhost:8084/api").replace(/\/$/, "");
  let res: Response;
  try {
    res = await fetch(base + "/files/upload", {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: form,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
  } catch { throw new CoreError("unavailable"); }
  const value: any = await res.json().catch(() => null);
  if (!res.ok || !value || value.code !== 200 || !value.data) {
    const err = new CoreError(res.status >= 500 ? "unavailable" : "validation", res.status >= 400 ? res.status : 502, value?.code);
    const code = value?.data?.code ?? value?.msg;
    if (typeof code === "string" && /^[A-Z][A-Z0-9_]{2,100}$/.test(code)) { err.failureCode = code; err.message = code; }
    if (typeof value?.data?.operationId === "string" && /^[a-f0-9-]{36}$/.test(value.data.operationId)) err.operationId = value.data.operationId;
    throw err;
  }
  if (!Array.isArray(value.data) || !value.data[0]) throw new CoreError("unavailable");
  return toMediaItem(value.data[0]);
}

/** 删除（含后端引用校验：被引用时 Core 返回 409/409.x）。 */
export async function mediaRemove(token: string, id: string): Promise<{ operationId: string; deleted: boolean; cleanupPending: boolean }> {
  return core(`files/${id}`, token, "DELETE");
}

export async function categoryTree(token: string, name?: string): Promise<CategoryPage> {
  const forwarded = new URLSearchParams();
  if (name) forwarded.set("name", name.slice(0, 100));
  forwarded.set("tree", "true");
  forwarded.set("limit", "500");
  const data = await core<{ categories: CategoryRow[]; total: number }>("category?" + forwarded, token);
  if (!Array.isArray(data.categories)) throw new CoreError("unavailable");
  return { items: data.categories, total: data.total };
}
export async function categoryCreate(token: string, body: CategoryInput): Promise<CategoryRow> {
  return core<CategoryRow>("category", token, "POST", body);
}
export async function categoryUpdate(token: string, id: number, body: Partial<CategoryInput>): Promise<CategoryRow> {
  return core<CategoryRow>(`category/${id}`, token, "PUT", body);
}
export async function categoryRemove(token: string, id: number): Promise<null> {
  return core<null>(`category/${id}`, token, "DELETE");
}

// ── 站点配置（M5/T06） ─────────────────────────────────────────────

/** 读存储形状（供后台读写；公开面不要直接用）。 */
export async function siteGet(token: string): Promise<import("./contracts").ManagedSiteConfig> {
  const data = await core<unknown>("site", token);
  try { return parseManagedSite(data); } catch { throw new CoreError("unavailable"); }
}

/** 按 section 写入整体配置（后端整体校验 parseSiteConfig + 公开媒体校验）。 */
export async function siteUpdate(token: string, value: unknown): Promise<import("./contracts").ManagedSiteConfig> {
  let input: import("./contracts").SiteWriteInput;
  try { input = parseSiteWrite(value); } catch { throw new CoreError("validation", 400); }
  const data = await core<unknown>("site", token, "PUT", input);
  try { return parseManagedSite(data); } catch { throw new CoreError("unavailable"); }
}
export async function sitePreviewImpact(token: string, value: unknown): Promise<import("./contracts").SiteLanguageImpactPreview> {
  let input: import("./contracts").SiteWriteInput;
  try { input = parseSiteWrite(value, true); } catch { throw new CoreError("validation", 400); }
  const data = await core<unknown>("site/language-impact/preview", token, "POST", input);
  try { return parseSiteImpact(data); } catch { throw new CoreError("unavailable"); }
}

/** 公开形状按语言（后台预览用，不直接用）。 */
export async function siteResolved(token: string, language: string): Promise<ResolvedSiteConfig> {
  return core<ResolvedSiteConfig>(`public/site?language=${encodeURIComponent(language)}`, token);
}

// ── T08：用户 / 角色 / C 端用户 / 认证来源 ─────────────────────────

export async function adminUserList(token: string, q: { page?: number; size?: number; account?: string; fullName?: string; status?: 0 | 1; roleId?: string }): Promise<AdminUserPage> {
  const params = new URLSearchParams();
  if (q.page) params.set("page", String(q.page));
  if (q.size) params.set("size", String(q.size));
  if (q.account) params.set("account", q.account);
  if (q.fullName) params.set("fullName", q.fullName);
  if (q.status !== undefined) params.set("status", String(q.status));
  if (q.roleId) params.set("roleId", q.roleId);
  // 后端把 { list, total } 摊在 data 里
  const raw = await core<{ list: AdminUserRow[]; total: number }>(`user/list?${params}`, token);
  if (!Array.isArray(raw.list) || !Number.isFinite(raw.total)) throw new CoreError("unavailable");
  const size = q.size ?? 15;
  const page = q.page ?? 1;
  return { items: raw.list.map(row => ({ ...row, id: String(row.id), roles: (row.roles || []).map(role => ({ id: String(role.id), name: role.name })) })), total: raw.total, page, pageSize: size, totalPages: Math.max(1, Math.ceil(raw.total / size)) };
}
export async function adminUserCreate(token: string, input: AdminUserCreateInput): Promise<AdminUserRow> {
  return core<AdminUserRow>("register", token, "POST", input);
}
export async function adminUserUpdate(token: string, id: string, input: AdminUserUpdateInput): Promise<null> {
  return core<null>("user", token, "PUT", { id, ...input });
}
export async function adminUserSetStatus(token: string, id: string, status: 0 | 1): Promise<null> {
  return core<null>("user/status/change", token, "PUT", { id, status });
}
export async function adminUserResetPassword(token: string, id: string): Promise<{ temporaryPassword: string }> {
  return core<{ temporaryPassword: string; expiresAt: number; requiresPasswordChange: true }>(`user/password/reset/${id}`, token, "PUT");
}
export async function adminUserRemove(token: string, id: string): Promise<null> {
  return core<null>(`user/${id}`, token, "DELETE");
}

export async function roleList(token: string, q: { page?: number; size?: number; name?: string }): Promise<RolePage> {
  const params = new URLSearchParams();
  if (q.page) params.set("page", String(q.page));
  if (q.size) params.set("size", String(q.size));
  if (q.name) params.set("name", q.name);
  const raw = await core<{ list: RoleRow[]; total: number }>(`role/list?${params}`, token);
  if (!Array.isArray(raw.list) || !Number.isFinite(raw.total)) throw new CoreError("unavailable");
  const size = q.size ?? 50;
  const page = q.page ?? 1;
  return { items: raw.list, total: raw.total, page, pageSize: size, totalPages: Math.max(1, Math.ceil(raw.total / size)) };
}
export async function rolePerms(token: string, id: number): Promise<string[]> {
  return core<string[]>(`role/one/${id}/perms`, token);
}
export async function roleGrantableCatalog(token: string): Promise<PermCatalogEntry[]> {
  return core<PermCatalogEntry[]>("role/grantable-catalog", token);
}
export async function roleCreate(token: string, input: RoleCreateInput): Promise<RoleRow> {
  return core<RoleRow>("role", token, "POST", input);
}
export async function roleUpdate(token: string, id: number, input: RoleUpdateInput): Promise<null> {
  return core<null>("role", token, "PUT", { id: String(id), ...input });
}
export async function roleUpdatePerms(token: string, id: number, menuCodes: string[]): Promise<null> {
  return core<null>(`role/${id}/perms`, token, "PUT", { menuCodes });
}
export async function roleRemove(token: string, id: number): Promise<null> {
  return core<null>(`role/${id}`, token, "DELETE");
}

export async function clientUserList(token: string, q: { page?: number; size?: number; keyword?: string; status?: string }): Promise<ClientUserPage> {
  const params = new URLSearchParams();
  if (q.page) params.set("page", String(q.page));
  if (q.size) params.set("size", String(q.size));
  if (q.keyword) params.set("keyword", q.keyword);
  if (q.status) params.set("status", q.status);
  return core<ClientUserPage>(`client-user/admin/list?${params}`, token);
}
export async function clientUserDetail(token: string, id: string): Promise<ClientUserDetail> {
  return core<ClientUserDetail>(`client-user/admin/${id}`, token);
}
export async function clientUserSetStatus(token: string, id: string, status: "active" | "banned"): Promise<null> {
  return core<null>(`client-user/admin/${id}/status`, token, "PUT", { status });
}

// ── i18n 词条 ────────────────────────────────────────────────────────────────

export type I18nNamespace = { namespace: string; keyCount: number; locales: string[]; contentRevision: number };
export type I18nNamespacesPage = { namespaces: I18nNamespace[] };
export type I18nEntry = { id: string; namespace: string; key: string; rowRevision: number; translations: Record<string, EditableContentText>; remark?: string; createDate?: string; updateDate?: string; extensions?: Record<string, EditableExtensionValue> };
export type I18nEntriesPage = { items: I18nEntry[]; total: number; page: number; pageSize: number; namespaceRevision: number; totalPages?: number };
export type I18nMissingEntry = { entryId: string; key: string; source: EditableContentText; remark?: string; rowRevision: number };
export type I18nMissingPage = { items: I18nMissingEntry[]; total: number };
export type I18nExportEntry = { key: string; translations: Record<string, EditableContentText>; remark?: string };
export type I18nImportEntry = { translations: Record<string, EditableContentText>; remark?: string };
export type I18nExportPayload = { namespace: string; entries: Record<string, I18nImportEntry> };
export type I18nImportInput = I18nExportPayload & { mode: "merge" | "replace" };
export type I18nImportResult = { created: number; updated: number; skipped: number; namespaceRevision: number };
export type I18nImportDifference = { key: string; kind: "created" | "updated"; locales: { locale: string; before: EditableContentText | null; after: EditableContentText | null; kind: "added" | "changed" | "removed" }[]; remark?: { before: string | null; after: string | null } };
export type I18nImportPreview = Pick<I18nImportResult, "created" | "updated" | "skipped"> & { namespace: string; expectedNamespaceRevision: number; inputDigest: string; previewDigest: string; previewToken: string; changes: I18nImportDifference[] };
export type I18nImportConfirmation = Pick<I18nImportPreview, "expectedNamespaceRevision" | "previewDigest" | "previewToken">;
export const I18N_READ = "platform:i18n:read";
export const I18N_WRITE = "platform:i18n:write";
function i18nEntry(value: I18nEntry): I18nEntry {
  if (!value || !/^[1-9][0-9]*$/.test(String(value.id)) || !Number.isSafeInteger(value.rowRevision) || value.rowRevision < 1 || typeof value.namespace !== "string" || typeof value.key !== "string" || !value.translations || typeof value.translations !== "object" || Array.isArray(value.translations) || !Object.values(value.translations).every(isEditableContentText)) throw new CoreError("unavailable");
  return { id: String(value.id), namespace: value.namespace, key: value.key, rowRevision: value.rowRevision, translations: { ...value.translations }, remark: value.remark ?? "", createDate: value.createDate, updateDate: value.updateDate,
    ...(value.extensions && { extensions: value.extensions }) };
}
export async function i18nNamespaces(token: string): Promise<I18nNamespacesPage> {
  const rows = await core<{ namespace: string; count: number; locales: string[]; contentRevision: number }[]>("system/i18n/namespaces", token);
  if (!Array.isArray(rows) || rows.some(row => !Number.isSafeInteger(row.contentRevision) || row.contentRevision < 0 || typeof row.namespace !== "string" || !Array.isArray(row.locales))) throw new CoreError("unavailable");
  return { namespaces: rows.map(row => ({ namespace: row.namespace, keyCount: row.count, locales: row.locales, contentRevision: row.contentRevision })) };
}
export async function i18nListEntries(token: string, query: { namespace: string; page?: number; pageSize?: number; keyword?: string }): Promise<I18nEntriesPage> {
  const params = new URLSearchParams({ namespace: query.namespace, page: String(query.page ?? 1), pageSize: String(query.pageSize ?? 50) });
  if (query.keyword) params.set("keyword", query.keyword);
  const data = await core<{ list: I18nEntry[]; total: number; page: number; pageSize: number; namespaceRevision: number }>(`system/i18n/entries?${params}`, token);
  if (!Array.isArray(data?.list) || !Number.isSafeInteger(data.namespaceRevision) || data.namespaceRevision < 0) throw new CoreError("unavailable");
  return { items: data.list.map(i18nEntry), total: data.total, page: data.page, pageSize: data.pageSize, namespaceRevision: data.namespaceRevision };
}
export async function i18nGetEntry(token: string, id: string): Promise<I18nEntry> { return i18nEntry(await core<I18nEntry>(`system/i18n/entries/${id}`, token)); }
export async function i18nCreateEntry(token: string, dto: { namespace: string; key: string; translations: Record<string, EditableContentText>; remark?: string } & ExtensionInput): Promise<I18nEntry> {
  return i18nEntry(await core<I18nEntry>("system/i18n/entries", token, "POST", dto));
}
export async function i18nUpdateEntry(token: string, id: string, dto: { expectedRevision: number; translations?: Record<string, EditableContentText>; remark?: string } & ExtensionInput): Promise<I18nEntry> {
  return i18nEntry(await core<I18nEntry>(`system/i18n/entries/${id}`, token, "PUT", dto));
}
export async function i18nDeleteEntry(token: string, id: string, expectedRevision: number): Promise<null> {
  return core<null>(`system/i18n/entries/${id}`, token, "DELETE", { expectedRevision });
}
export async function i18nListMissing(token: string, namespace: string, locale: string): Promise<I18nMissingPage> {
  const items = await core<I18nMissingEntry[]>(`system/i18n/missing?namespace=${encodeURIComponent(namespace)}&locale=${encodeURIComponent(locale)}`, token);
  if (!Array.isArray(items) || items.some(row => typeof row.entryId !== "string" || !/^[1-9][0-9]*$/.test(row.entryId) || !Number.isSafeInteger(row.rowRevision) || row.rowRevision < 1)) throw new CoreError("unavailable");
  return { items, total: items.length };
}
export async function i18nWriteTranslation(token: string, dto: { entryId: string; namespace: string; key: string; locale: string; text: EditableContentText; expectedRevision: number }): Promise<I18nEntry> {
  return i18nEntry(await core<I18nEntry>("system/i18n/translation", token, "PUT", dto));
}
export async function i18nExport(token: string, namespace: string): Promise<I18nExportPayload> {
  return core<I18nExportPayload>(`system/i18n/export?namespace=${encodeURIComponent(namespace)}`, token);
}
export async function i18nPreviewImport(token: string, input: I18nImportInput): Promise<I18nImportPreview> {
  const value = await core<I18nImportPreview>("system/i18n/import/preview", token, "POST", input);
  if (!value || !Array.isArray(value.changes) || !Number.isSafeInteger(value.expectedNamespaceRevision) || value.expectedNamespaceRevision < 0 || !/^[a-f0-9]{64}$/.test(value.previewDigest) || !/^[a-f0-9]{64}$/.test(value.inputDigest) || typeof value.previewToken !== "string" || value.previewToken.length > 2048) throw new CoreError("unavailable");
  return value;
}
export async function i18nImport(token: string, dto: I18nImportInput & I18nImportConfirmation): Promise<I18nImportResult> {
  const value = await core<I18nImportResult>("system/i18n/import", token, "POST", dto);
  if (!value || ![value.created, value.updated, value.skipped, value.namespaceRevision].every(number => Number.isSafeInteger(number) && number >= 0)) throw new CoreError("unavailable");
  return value;
}

// ── 公开文件代理（媒体缩略图 / 原图） ─────────────────────────────────
// 浏览器的 <img src="/api/proxy/file/..."> 请求的是 mosaic-admin 自己的源，
// 这里转发给 Core 的 /proxy/file。是否公开由 Core 判定（accessType=public），BFF 不放宽权限。

export async function publicFile(fileKey: string): Promise<Response> {
  // oxlint-disable-next-line no-control-regex -- Reject C0 controls and DEL in file keys.
  if (!fileKey || fileKey.length > 1024 || [".", ".."].includes(fileKey) || /[\x00-\x1f\x7f]/.test(fileKey) || Buffer.from(fileKey, "utf8").toString("utf8") !== fileKey) throw new CoreError("validation", 400);
  const base = (process.env.MOSAIC_API_URL || "http://localhost:8084/api").replace(/\/$/, "");
  let res: Response;
  try {
    res = await fetch(base + "/proxy/file/" + encodeURIComponent(fileKey), { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) });
  } catch { throw new CoreError("unavailable"); }
  if (res.status === 403 || res.status === 404) throw new CoreError(res.status === 403 ? "forbidden" : "notFound", res.status);
  if (!res.ok) throw new CoreError("unavailable");
  const type = res.headers.get("content-type") || "application/octet-stream";
  const headers: Record<string, string> = { "Content-Type": type, "X-Content-Type-Options": "nosniff", "Cache-Control": res.headers.get("cache-control") || "public, max-age=3600" };
  const disposition = res.headers.get("content-disposition"); if (disposition) headers["Content-Disposition"] = disposition;
  const etag = res.headers.get("etag"); if (etag) headers.ETag = etag;
  return new Response(res.body, { status: 200, headers });
}
/** Registered media only; Core verifies the actor and private ownership. */
export async function mediaContent(token: string, id: string, variant = "original"): Promise<Response> {
  if (!/^[1-9]\d*$/.test(id)) throw new CoreError("validation", 400);
  if (!["original", "thumbnail"].includes(variant)) throw new CoreError("validation", 400);
  const base = (process.env.MOSAIC_API_URL || "http://localhost:8084/api").replace(/\/$/, "");
  let response: Response;
  try { response = await fetch(`${base}/files/${id}/content?variant=${variant}`, { headers: { Authorization: "Bearer " + token }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) }); }
  catch { throw new CoreError("unavailable"); }
  if ([401, 403, 404].includes(response.status)) throw new CoreError(response.status === 401 ? "unauthenticated" : response.status === 403 ? "forbidden" : "notFound", response.status);
  if (!response.ok) throw new CoreError("unavailable");
  const type = response.headers.get("content-type") || "application/octet-stream";
  const inline = /^(image\/(png|jpeg|gif|webp)|audio\/|video\/)/i.test(type);
  const disposition = response.headers.get("content-disposition") || `inline; filename="media-${id}"`;
  return new Response(response.body, { status: response.status, headers: {
    "Content-Type": inline ? type : "application/octet-stream",
    "Content-Disposition": inline ? disposition : disposition.replace(/^inline\b/i, "attachment"),
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin",
  } });
}

export function sessionHeader(token: string, maxAge: number) {
  let secure = false;
  try { secure = publicOrigin().startsWith("https:"); } catch { /* publicOrigin throws when MOSAIC_ADMIN_PUBLIC_URL is unset in production */ }
  return SESSION_COOKIE + "=" + encodeURIComponent(token) + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + maxAge + (secure ? "; Secure" : "");
}

export function oauthReturnHeader(path: string, maxAge: number) {
  let secure = false;
  try { secure = publicOrigin().startsWith("https:"); } catch {}
  return OAUTH_RETURN_COOKIE + "=" + encodeURIComponent(path) + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + maxAge + (secure ? "; Secure" : "");
}
export function readOauthReturn(headers: Headers) {
  const value = headers.get("cookie")?.split(";").map(v => v.trim()).find(v => v.startsWith(OAUTH_RETURN_COOKIE + "="));
  if (!value) return undefined;
  try {
    const path = decodeURIComponent(value.slice(OAUTH_RETURN_COOKIE.length + 1));
    return /^\/oauth\/interaction\/[A-Za-z0-9_-]{8,128}$/.test(path) ? path : undefined;
  } catch { return undefined; }
}

// ── 授权预览 token（M4） ────────────────────────────────────────────
// Admin BFF 签发预览令牌，Core 校验签名、快照及签发人当前的内容读取权限。

const PREVIEW_TTL_MS = 60 * 60 * 1000; // 1 小时

function previewSecret(): string {
  const v = process.env.MOSAIC_PREVIEW_SECRET;
  if (v) return v;
  if (process.env.NODE_ENV !== "production") return "mosaic-preview-dev";
  throw new CoreError("unavailable");
}

import { createHmac, timingSafeEqual } from "node:crypto";

export type PromotionPreviewPin = { key: string; version: number; language: string };

function signPreview(payload: { aud: "article-preview"; actorId: string; articleId: string; versionId: number; language: string; expiresAt: number; promotion?: PromotionPreviewPin | null; metadata?: string | null }): string {
  const json = JSON.stringify(payload);
  const hmac = createHmac("sha256", previewSecret()).update(json).digest("base64url");
  return Buffer.from(json).toString("base64url") + "." + hmac;
}

export function createPreviewToken(actorId: string, articleId: string, versionId: number, language: string, promotion?: PromotionPreviewPin | null, metadata?: string | null): string {
  return signPreview({ promotion, metadata, aud: "article-preview", actorId, articleId: String(articleId), versionId, language, expiresAt: Date.now() + PREVIEW_TTL_MS });
}

export function verifyPreviewToken(token: string): { actorId: string; articleId: string; versionId: number; language: string } | null {
  try {
    const dot = token.lastIndexOf(".");
    if (dot < 1) return null;
    const jsonB64 = token.slice(0, dot);
    const sig = token.slice(dot + 1);
    const json = Buffer.from(jsonB64, "base64url").toString("utf8");
    const expected = createHmac("sha256", previewSecret()).update(json).digest();
    if (!/^[A-Za-z0-9_-]{43}$/.test(sig)) return null;
    const actual = Buffer.from(sig, "base64url");
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
    const payload = JSON.parse(json);
    if (payload.aud !== "article-preview" || typeof payload.articleId !== "string" || !/^[1-9][0-9]*$/.test(payload.articleId) || !Number.isSafeInteger(payload.versionId) || payload.versionId < 1 || typeof payload.language !== "string" || canonicalLanguageTag(payload.language) !== payload.language) return null;
    const expiresAt = Number(payload.expiresAt);
    if (typeof payload.actorId !== "string" || !/^[1-9][0-9]*$/.test(payload.actorId) || !Number.isFinite(expiresAt)) return null;
    if (Date.now() > expiresAt) return null;
    return { actorId: payload.actorId, articleId: payload.articleId, versionId: payload.versionId, language: payload.language };
  } catch { return null; }
}
export function tokenAge(token: string) {
  try { const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()); if (!Number.isSafeInteger(payload.exp)) throw new Error(); return Math.max(0, Math.floor(payload.exp - Date.now() / 1000)); }
  catch { throw new CoreError("unavailable"); }
}

async function contentWrite(path: string, token: string, method: string, body: unknown): Promise<ContentWriteResult> {
  const value = await core<ContentWriteResult>(path, token, method, body);
  if (!value || !Number.isSafeInteger(value.id) || !Number.isSafeInteger(value.editRevision) || value.editRevision < 1 || (value.versionId !== null && !Number.isSafeInteger(value.versionId)) || typeof value.available !== "boolean" || typeof value.language !== "string" || typeof value.translationGroup !== "string" || typeof value.status !== "string") throw new CoreError("unavailable");
  return value;
}
import { canonicalLanguageTag } from "@mosaic-base/site-contract";
