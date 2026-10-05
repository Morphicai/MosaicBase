import { getLanguagePreference, t } from "./i18n";

/**
 * 服务端错误码 → 字典键。
 *
 * `console-api/*` 那些代理路由在服务端运行，**读不到浏览器的语言选择**
 * （语言存在 `localStorage`），所以它们只回一个稳定的错误码，由这里翻成当前
 * 界面语言。代理仍然附一个中文 `msg` 作为兜底可读信息，但界面不再直接显示它
 * ——否则英文界面会在同一次渲染里混进中文。
 */
const ERROR_KEYS: Record<string, string> = {
    UNAVAILABLE: "common.error.unavailable",
    SESSION_EXPIRED: "common.error.sessionexpired",
    FORBIDDEN_ORIGIN: "common.error.origin",
    INVALID_PATH: "common.error.path",
    NOT_FOUND: "common.error.notfound",
    UNAUTHORIZED: "common.error.unauthorized",
};

function translateError(body: { code?: number; error?: string; msg?: string }): string {
    const key = body.error ? ERROR_KEYS[body.error] : undefined;
    // 有已知错误码就按当前界面语言翻译；否则回落到服务端消息（例如业务模块
    // 返回的具体校验错误——那些本来就是中文业务文案，且信息量更大）。
    if (key) return t(key, getLanguagePreference());
    return body.msg || t("common.error.generic", getLanguagePreference());
}

export async function api<T>(
    path: string,
    options: RequestInit & { preservePage?: boolean } = {},
): Promise<T> {
    const { preservePage, ...requestOptions } = options;
    const response = await fetch("/console-api" + path, {
        ...requestOptions,
        cache: "no-store",
        headers: {
            ...(options.body instanceof FormData
                ? {}
                : { "Content-Type": "application/json" }),
            ...options.headers,
        },
    });
    const body = await response.json();
    if (response.status === 401 && path.startsWith("/core/")) {
        if (!preservePage) window.location.assign("/login?expired=1");
        throw Error(t("session.expired.error", getLanguagePreference()));
    }
    if (!response.ok || body.code !== 200) throw Error(translateError(body));
    return body.data;
}
