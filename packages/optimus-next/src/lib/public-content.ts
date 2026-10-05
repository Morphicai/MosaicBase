import { cache } from "react";
import { headers } from "next/headers";
import { localeFromPathname } from "./locale";
import {
    defaultSiteConfig,
    parseResolvedSiteConfig,
    resolveSiteConfig,
    type ResolvedSiteConfig,
} from "@optimus/site-contract";
import type { Article, ArticleListResponse } from "@optimus/client-sdk";

/**
 * 当前请求的语言。
 *
 * `proxy.ts` 把 URL 里的语言段写进 `x-optimus-locale` 请求头，这里读取它。
 * 这样做的收益是：根布局、robots、sitemap 以及尚未迁移到 `[locale]/` 的页面
 * 都能自动跟随语言，不必逐个改签名。读不到头时（例如不在请求上下文里、
 * 或路径本来就没有语言段）回退到默认语言。
 */
export async function requestLanguage(): Promise<string | undefined> {
    try {
        const store = await headers();
        const explicit = store.get("x-optimus-locale");
        if (explicit) return explicit;
        const path = store.get("x-optimus-pathname") || store.get("x-optimus-page-path");
        return path ? localeFromPathname(path) || undefined : undefined;
    } catch {
        return undefined;
    }
}

export function contentGateway() {
    return (process.env.OPTIMUS_GATEWAY_URL || "http://localhost:8084").replace(
        /\/$/,
        "",
    );
}

/** 内容服务的响应状态，用来区分「服务坏了」与「请求不合法」。 */
class ContentError extends Error {
    constructor(
        message: string,
        readonly status: number | null,
    ) {
        super(message);
    }
}

async function publicData<T>(path: string): Promise<T | null> {
    let response: Response;
    try {
        response = await fetch(contentGateway() + "/api/public/" + path, {
            cache: "no-store",
            signal: AbortSignal.timeout(10000),
        });
    } catch (error) {
        throw new ContentError((error as Error).message, null);
    }
    if (response.status === 404) return null;
    if (!response.ok)
        throw new ContentError(
            "Content service unavailable: " + response.status,
            response.status,
        );
    const result = await response.json();
    if (result.code !== 200)
        throw new ContentError("Content service did not return public data", null);
    return result.data;
}

/**
 * 取某一语言的站点文案。
 *
 * 回退只在「服务真的不可达」时发生——传输失败或 5xx，且回退结果带上请求语言，
 * 不让一次网络抖动把站点悄悄变回默认语言。4xx 直接抛出：那说明请求本身不合法
 * （例如语言未启用），静默回退会掩盖错误（design.md D4/D6）。
 */
export const getSite = cache(
    async (language?: string): Promise<ResolvedSiteConfig> => {
        const effective = language ?? (await requestLanguage());
        const query = effective ? "?language=" + encodeURIComponent(effective) : "";
        try {
            const site = await publicData<unknown>("site" + query);
            if (!site) throw new ContentError("Site configuration missing", 404);
            return parseResolvedSiteConfig(site);
        } catch (error) {
            const status = error instanceof ContentError ? error.status : null;
            if (status !== null && status < 500) throw error;
            // 回退结果带上请求语言，不让一次网络抖动把站点变回默认语言。
            return resolveSiteConfig(
                defaultSiteConfig(
                    process.env.SITE_PUBLIC_URL || "http://localhost:8086",
                ),
                effective,
            );
        }
    },
);

export const getArticle = cache(
    async (slug: string, language?: string): Promise<Article | null> => {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
        const effective = language ?? (await requestLanguage());
        return publicData<Article>(
            "articles/slug/" +
                encodeURIComponent(slug) +
                (effective ? "?language=" + encodeURIComponent(effective) : ""),
        );
    },
);

export const getArticles = cache(
    async (
        page = 1,
        keyword = "",
        category = "",
        pageSize = 12,
        language?: string,
    ): Promise<ArticleListResponse> => {
        const effective = language ?? (await requestLanguage());
        const data = await publicData<ArticleListResponse>(
            "articles?" +
                new URLSearchParams({
                    page: String(page),
                    pageSize: String(pageSize),
                    keyword,
                    ...(category ? { categoryCode: category } : {}),
                    ...(effective ? { language: effective } : {}),
                }),
        );
        if (!data) throw Error("Content listing unavailable");
        return data;
    },
);

export function siteUrl(site: ResolvedSiteConfig, path: string) {
    return new URL(path, site.publicUrl).toString();
}
