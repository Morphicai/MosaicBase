import { CONTENT_MODELS_API } from "@/lib/content-models-contract";
import type { InterfaceKey } from "@/lib/interface-text";

/**
 * 内容管理面的一次失败。`code` 是 Core 的稳定失败码（CONTENT_*），或 Admin 归一化出的
 * unavailable / forbidden / notfound / unauthenticated / invalid；`fields` 是字段键到错误码的映射，
 * 键的形状与 Core 一致：共享字段是字段键，按语言区分的字段是 `localized.<locale>.<字段键>`。
 */
export type ContentFailure = { code: string; fields: Record<string, string>; reason: string };

const CONTENT_CODE = /^CONTENT_[A-Z_]{1,80}$/;

function normalize(value: unknown, status: number): ContentFailure {
    const source = (value ?? {}) as Record<string, unknown>;
    const code = typeof source.failureCode === "string" && CONTENT_CODE.test(source.failureCode) ? source.failureCode
        : status === 403 ? "forbidden"
        : status === 401 ? "unauthenticated"
        : status === 404 ? "notfound"
        : status >= 500 ? "unavailable"
        : "invalid";
    const fields: Record<string, string> = {};
    if (source.fields && typeof source.fields === "object") {
        for (const [key, issue] of Object.entries(source.fields as Record<string, unknown>)) if (typeof issue === "string") fields[key] = issue;
    }
    return { code, fields, reason: typeof source.message === "string" ? source.message.slice(0, 300) : "" };
}

/** 经 Admin BFF 调用内容管理面。失败统一抛出 ContentFailure，调用方只按失败码决定提示。 */
export async function contentRequest<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    let response: Response;
    try {
        response = await fetch(`${CONTENT_MODELS_API}/${path}`, {
            method,
            cache: "no-store",
            signal: AbortSignal.timeout(30_000),
            ...(body !== undefined ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
        });
    } catch {
        throw { code: "unavailable", fields: {}, reason: "" } satisfies ContentFailure;
    }
    const value: unknown = await response.json().catch(() => null);
    if (!response.ok || !value || typeof value !== "object" || "error" in value) throw normalize(value, response.status);
    return value as T;
}

/** 这些失败都说明页面手里的版本已经落后：继续提交只会一再被拒，必须重新加载后再改。 */
const STALE = new Set([
    "CONTENT_REVISION_CONFLICT",
    "CONTENT_RECORD_CONFLICT",
    "CONTENT_CANDIDATE_MODIFIED",
    "CONTENT_RECORD_ARCHIVED",
    "CONTENT_RECORD_NOT_FOUND",
    "CONTENT_MODEL_NOT_FOUND",
    "CONTENT_MODEL_NOT_ACTIVE",
    "CONTENT_CURSOR_INVALID",
]);

/** 页面拿到的版本已经落后，表单应停止提交并提示重新加载。 */
export function isStaleFailure(code: string): boolean {
    return STALE.has(code);
}

/** 失败码到界面文案键：调用方不需要认识每一个失败码，只按它属于哪一类来提示。 */
export function contentFailureKey(code: string, hasFields: boolean, hasReason: boolean): InterfaceKey {
    if (hasFields || code === "CONTENT_FIELDS_INVALID") return "admin.content.error.fields";
    if (code === "CONTENT_SCOPE_NOT_FOUND" || code === "CONTENT_APP_DISABLED") return "admin.content.error.scope";
    if (isStaleFailure(code)) return "admin.content.error.stale";
    if (code === "forbidden" || code === "CONTENT_FORBIDDEN") return "admin.content.error.forbidden";
    if (code === "notfound") return "admin.content.error.notfound";
    if (code === "unauthenticated") return "admin.content.error.unauthenticated";
    if (code === "unavailable" || code === "CONTENT_ENGINE_UNAVAILABLE") return "admin.content.error.unavailable";
    if (code === "invalid") return "admin.content.error.plain";
    return hasReason ? "admin.content.error.invalid" : "admin.content.error.plain";
}

/** 字段错误码到文案键。Core 的错误码是大写标识符，界面键按约定只用小写字母与数字。 */
const FIELD_ISSUES: Record<string, string> = {
    UNKNOWN_FIELD: "unknownfield",
    REQUIRED: "required",
    TYPE: "type",
    TOO_LONG: "toolong",
    LINK: "link",
    OPTION: "option",
    NUMBER: "number",
    DATE: "date",
    MEDIA: "media",
    NOT_LOCALIZED: "notlocalized",
    NOT_SHARED: "notshared",
    LOCALE: "locale",
};

export function contentFieldIssueKey(issue: string): InterfaceKey {
    const key = FIELD_ISSUES[issue.toUpperCase()];
    return (key ? `admin.content.fielderror.${key}` : "admin.content.fielderror.type") as InterfaceKey;
}

/** 失败的统一提示：文案键 + 可选的 Core 原因，交给界面按当前字典渲染。 */
export function contentFailureNotice(failure: ContentFailure): { key: InterfaceKey; values: Record<string, unknown> } {
    return { key: contentFailureKey(failure.code, Object.keys(failure.fields).length > 0, failure.reason !== ""), values: failure.reason ? { reason: failure.reason } : {} };
}
