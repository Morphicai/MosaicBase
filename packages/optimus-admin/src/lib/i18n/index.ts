"use client";

import zhCN from "./zh-CN.json";
import enUS from "./en-US.json";

/**
 * 后台界面字典。
 *
 * 存的是**界面**文案，不是站点文案——站点文案在 CMS 里按语言维护，经
 * `@optimus/site-contract` 的 `resolveSiteConfig` 下发。两者职责不重叠。
 *
 * 键约定沿用 i18n-next skill 的规则（`^[a-z0-9]+(\.[a-z0-9]+){2,5}$`，3–6 段、
 * 小写、点分隔、每段至少 3 字符），占位符用 ICU `{name}`。但**不采用** skill 里的
 * `local-i18n/` 暂存与 `sync.mjs` 服务端同步流程——那套流程是给「后端下发文案」用的，
 * 与本组「文案随构建产物一起走、不依赖 CMS」的要求正相反，所以只借约定、不借流程。
 *
 * 本模块**零依赖**：不引入 `next-intl` / `react-i18next`。后台只有两种语言、
 * 一个取词函数，框架带来的配置面与调试成本超过收益。
 */
export const LANGUAGE_STORAGE_KEY = "optimus-admin-language";

export const DEFAULT_LANGUAGE = "zh-CN";

export type AdminLanguage = "zh-CN" | "en-US";

const dictionaries: Record<AdminLanguage, Record<string, string>> = {
    "zh-CN": zhCN as Record<string, string>,
    "en-US": enUS as Record<string, string>,
};

export const ADMIN_LANGUAGES: AdminLanguage[] = ["zh-CN", "en-US"];

/** 语言代码是否受支持；用于校验 `localStorage` 里读到的历史值。 */
export function isAdminLanguage(value: unknown): value is AdminLanguage {
    return typeof value === "string" && value in dictionaries;
}

/**
 * 取词。
 *
 * 缺失键的处理：回退到默认语言；若默认语言也没有（说明键名写错或字典未同步），
 * 返回一个**可见**的标记而不是空串——静默显示空白会让「翻译漏了」看起来像
 * 「界面本来就没有这一项」，那是最难发现的一类缺陷。
 *
 * 回退时同时回退到默认语言的文案，不混用：`t(key, lang)` 要么给出该语言的
 * 完整文案，要么给出默认语言的完整文案，不会出现半句中文半句英文。
 */
export function t(
    key: string,
    language: AdminLanguage = DEFAULT_LANGUAGE,
    params?: Record<string, string | number>,
): string {
    const text = dictionaries[language]?.[key] ?? dictionaries[DEFAULT_LANGUAGE][key];
    if (text === undefined) return `⟦${key}⟧`;
    if (!params) return text;
    return text.replace(/\{(\w+)\}/g, (match, name: string) =>
        name in params ? String(params[name]) : match,
    );
}

/** 供语言切换入口使用的订阅表，让同一页面里的多个取词点一起更新。 */
const listeners = new Set<() => void>();
let current: AdminLanguage = DEFAULT_LANGUAGE;
let hydrated = false;

/**
 * 读取已保存的语言偏好。
 *
 * 首次调用发生在浏览器里时读 `localStorage` 并同步 `current`；服务端渲染阶段
 * `window` 不存在，返回默认语言。**首屏渲染用默认语言**是刻意选择：读
 * `localStorage` 只能发生在客户端，若首屏用偏好语言会导致服务端与客户端
 * 输出不一致（hydration 不匹配），而运营者看到的短暂默认语言远好过整页报错。
 */
export function getLanguagePreference(): AdminLanguage {
    if (typeof window === "undefined") return DEFAULT_LANGUAGE;
    if (!hydrated) {
        hydrated = true;
        const stored = window.localStorage.getItem(LANGUAGE_STORAGE_KEY);
        if (isAdminLanguage(stored)) current = stored;
    }
    return current;
}

export function setLanguagePreference(language: AdminLanguage): void {
    current = language;
    hydrated = true;
    if (typeof window !== "undefined") {
        window.localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    }
    for (const listener of listeners) listener();
}

export function subscribeLanguage(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** 供测试与预渲染读取当前值，不触发 `localStorage` 副作用。 */
export function peekLanguage(): AdminLanguage {
    return current;
}

/**
 * 界面错误文案的解析。
 *
 * 约定：以 `$` 开头的字符串是**字典键**（如 `$login.offline.error`），其余按
 * 原样显示。这样同一个 state 既能存「由界面控制的通用提示」，也能存「服务端
 * 返回的具体原因」——前者随界面语言切换而变，后者本来就是后端的业务文案。
 *
 * 为什么不直接在存 state 时就翻译：错误可能在界面语言切换之前就已产生，
 * 提前翻译会把它固定在旧语言上，同一次渲染里就会出现两种语言。
 */
export function resolveMessage(value: string, language: AdminLanguage): string {
    if (!value) return "";
    return value.startsWith("$") ? t(value.slice(1), language) : value;
}
