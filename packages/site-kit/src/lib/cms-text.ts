/**
 * Portal 文案的 CMS 优先版本：先从 `portal` namespace（`/api/i18n/:namespace`）取，
 * 取不到 fallback 到 `lib/ui-text.ts` 的内置 zh/en 词条。
 *
 * Portal 是首个 CMS 词条的消费者——后台词条和 Portal 词条用同一种形状，这个helper
 * 只是读取侧包装。key相对于命名空间（例如 `blog.searchButton`）。
 */

import { uiText, type UiText } from "./ui-text";

import { cache } from "react";
import { withPublicSdk } from "../platform/server";
import { PUBLIC_SITE_NAMESPACE, publicSiteCopy, type PublicSiteCopy, type PublicSiteCopyKey } from "@mosaic-base/site-contract";

async function loadMessages(locale: string): Promise<Record<string, string>> {
    try {
        return await withPublicSdk('i18n.messages', sdk => sdk.load(PUBLIC_SITE_NAMESPACE, locale));
    } catch {
        return {};
    }
}

export type CmsText = (key: string) => string | undefined;

/** 服务端在 layout/页面里并发调用，参数 locale 一致即可 (SSR per request) */
export const cmsText = cache(async (locale: string): Promise<CmsText> => {
    const messages = await loadMessages(locale);
    return (key: string) => {
        const value = messages[key];
        return typeof value === "string" && value.trim()
            ? value.trim()
            : undefined;
    };
});

export const publicSiteText = cache(async (locale: string): Promise<PublicSiteCopy> => {
    const dictionary = await withPublicSdk('i18n.messages', async sdk => typeof sdk.loadResolved === 'function'
        ? sdk.loadResolved(PUBLIC_SITE_NAMESPACE, locale)
        : { messages: await sdk.load(PUBLIC_SITE_NAMESPACE, locale), resolvedLocales: undefined }).catch(() => undefined);
    const builtInLocale = locale === 'zh-CN' ? 'zh-CN' : 'en-US';
    const fallbackLocales: NonNullable<PublicSiteCopy['fallbackLocales']> = {};
    const pairs = Object.entries(publicSiteCopy).map(([key, values]) => {
        const text = dictionary?.messages[key]?.trim();
        const resolved = text ? dictionary?.resolvedLocales?.[key] : builtInLocale;
        if (resolved && resolved !== locale) fallbackLocales[key as PublicSiteCopyKey] = resolved;
        return [key, text || values[builtInLocale === 'zh-CN' ? 1 : 0]];
    });
    return { ...Object.fromEntries(pairs), fallbackLocales } as PublicSiteCopy;
});

/** Portal 里替换 ui-text 的便捷拼装：按 locale 选用指定 CMS keys,fallback 到 ui-text。 */
export type ResolvedPortalText = {
    searchPlaceholder: string;
    searchButton: string;
    clearSearch: string;
    emptyArticles: string;
    noMatches: (keyword: string) => string;
    notFoundTitle: string;
    notFoundDescription: string;
    backToHome: string;
    viewDocs: string;
};

export function resolvePortalText(
    cms: CmsText,
    ui: UiText,
): ResolvedPortalText {
    const pick = (k: string) => cms(k);
    return {
        searchPlaceholder:
            pick("blog.searchPlaceholder") ?? ui.searchPlaceholder,
        searchButton: pick("blog.searchButton") ?? ui.searchButton,
        clearSearch: pick("blog.clearSearch") ?? ui.clearSearch,
        emptyArticles: pick("blog.emptyArticles") ?? ui.emptyArticles,
        noMatches: (keyword) => {
            // 参数化字符串：参数必须看用户输入,不能由 CMS 提供,硬编码在各处使用。
            // CMS {keyword} 占位符保留可到未来 (("{keyword}" or ${keyword}))。
            const template = pick("blog.noMatches");
            return template
                ? template.replaceAll("{keyword}", keyword)
                : ui.noMatches(keyword);
        },
        notFoundTitle: pick("notFound.title") ?? ui.notFoundTitle,
        notFoundDescription:
            pick("notFound.description") ?? ui.notFoundDescription,
        backToHome: pick("notFound.backToHome") ?? ui.backToHome,
        viewDocs: pick("nav.viewDocs") ?? ui.viewDocs,
    };
}
