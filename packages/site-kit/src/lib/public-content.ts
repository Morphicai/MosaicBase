/** Portal page semantics over the verified public SDK. React cache only merges one render request. */
import { cache } from "react";
import type { ResolvedSiteConfig } from "@mosaic-base/site-contract";
import type { Article, ArticleListResponse } from "@mosaic-base/client-sdk";
import { withPublicSdk } from "../platform/server";

export class PublicContentError extends Error {
    constructor(message: string, public readonly status?: number) {
        super(message);
        this.name = "PublicContentError";
    }
}

async function read<T>(request: () => Promise<T>): Promise<T> {
    try {
        return await request();
    } catch (error) {
        const failure = error as { message?: string; status?: number };
        throw new PublicContentError(
            failure?.message || "Content service unavailable",
            failure?.status ?? 502,
        );
    }
}

/**
 * 路由参数里的 slug 可能已被百分号编码（非 ASCII 的 slug 尤其如此），也可能没有。
 * 先尝试解码再统一编码一次，避免二次编码。
 */
function normalizeSlug(slug: string): string {
    try {
        return decodeURIComponent(slug);
    } catch {
        return slug;
    }
}

/**
 * 站点配置（已按语言解析）。不指定语言得到默认语言，响应里的 `language` 即默认语言。
 * 站点没有启用该语言时后端返回 400，这里抛出——调用方（语言路由）应在此之前
 * 就用启用语言列表把无效语言挡成 404。
 */
export const getSite = cache(
    (language?: string): Promise<ResolvedSiteConfig> =>
        read(() => withPublicSdk('mosaic.site.config', sdk => sdk.getConfig(language))),
);

/**
 * 站点默认语言。不指定语言取站点配置，响应里的 `language` 就是默认语言（与 proxy 的做法一致）。
 * 给 hreflang 的 `x-default` 用；与 `getSite` 共享按请求的缓存，不会多打后端。
 */
export async function getDefaultLanguage(): Promise<string> {
    return (await getSite()).language;
}

export interface ArticleListOptions {
    page?: number;
    pageSize?: number;
    categoryCode?: string;
    keyword?: string;
    /** 不指定则由后端按站点默认语言处理。 */
    language?: string;
}

/** 已发布文章列表，按发布时间倒序。 */
export async function getArticles({
    page = 1,
    pageSize = 12,
    categoryCode,
    keyword,
    language,
}: ArticleListOptions = {}): Promise<ArticleListResponse> {
    return read(() =>
        withPublicSdk('mosaic.content.articles', sdk => sdk.list({
            page,
            pageSize,
            categoryCode: categoryCode || undefined,
            keyword: keyword || undefined,
            language,
            sortBy: "publishedAt",
            sortOrder: "DESC",
        })),
    );
}

/**
 * 按 slug 读一篇已发布文章。不存在、已撤下、该语言下没有这篇译文，都是 `null`。
 * 只有故障才抛出。
 */
export const getArticle = cache(
    (slug: string, language?: string): Promise<Article | null> =>
        read(() =>
            withPublicSdk('mosaic.content.articles', sdk => sdk.getBySlug(normalizeSlug(slug), language)),
        ),
);

/**
 * 站点配置，但语言没有启用时返回 `null` 而不是抛出。
 *
 * 给 `generateMetadata` 用：Next 会让页面的元信息与布局并行渲染，布局对未启用语言会
 * `notFound()`，元信息这边若在后端的 400 上先抛出，404 就会变成 500。其余失败（连不上、5xx、
 * 响应不合契约）照旧抛出——那是服务故障。
 */
export async function getEnabledSite(
    language: string,
): Promise<ResolvedSiteConfig | null> {
    try {
        return await getSite(language);
    } catch (error) {
        if (error instanceof PublicContentError && error.status === 400)
            return null;
        throw error;
    }
}

/**
 * 站点启用的语言里，真正有文案的那些（`copyMissing` 为 false）。
 * 首页与博客列表的 hreflang 只声明这些：没有文案的语言，页面内容是回退来的，不是该语言的页面。
 */
export async function getLanguagesWithCopy(
    enabledLanguages: string[],
): Promise<string[]> {
    const sites = await Promise.all(
        enabledLanguages.map((language) => getSite(language)),
    );
    return enabledLanguages.filter((_, index) => !sites[index].copyMissing);
}

/** 翻页上限：防止后端行为异常（如 totalPages 恒大）时无限循环。 */
const MAX_PAGES = 200;

/**
 * 某语言下**全部**已发布文章（列表项，不含译文列表）。
 *
 * 公开列表接口的 `pageSize` 没有上限，但这里用固定页大小一页页取，不依赖那个行为。
 * 超过翻页上限就抛出，**不返回被截断的结果**：一份缺了一半文章的 sitemap 比没有更糟，
 * 会让搜索引擎以为那些页面被撤下了。
 */
export async function getAllArticles(
    language: string,
    pageSize = 100,
    maxPages = MAX_PAGES,
): Promise<ArticleListResponse["items"]> {
    const items: ArticleListResponse["items"] = [];
    for (let page = 1; ; page++) {
        if (page > maxPages)
            throw new PublicContentError(
                `文章数量超过 sitemap 的翻页上限（page limit ${maxPages}）`,
            );
        const result = await getArticles({ page, pageSize, language });
        items.push(...result.items);
        if (page >= result.totalPages) return items;
    }
}
