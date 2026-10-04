import { cache } from "react";
import {
    defaultSiteConfig,
    parseSiteConfig,
    type SiteConfig,
} from "@optimus/site-contract";
import type { Article, ArticleListResponse } from "@optimus/client-sdk";

export function contentGateway() {
    return (process.env.OPTIMUS_GATEWAY_URL || "http://localhost:8084").replace(
        /\/$/,
        "",
    );
}
async function publicData<T>(path: string): Promise<T | null> {
    const response = await fetch(contentGateway() + "/api/public/" + path, {
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
    });
    if (response.status === 404) return null;
    if (!response.ok)
        throw Error("Content service unavailable: " + response.status);
    const result = await response.json();
    if (result.code !== 200)
        throw Error("Content service did not return public data");
    return result.data;
}
export const getSite = cache(async (): Promise<SiteConfig> => {
    try {
        const site = await publicData<SiteConfig>("site");
        return parseSiteConfig(site);
    } catch {
        return defaultSiteConfig(
            process.env.SITE_PUBLIC_URL || "http://localhost:8086",
        );
    }
});
export const getArticle = cache(
    async (slug: string): Promise<Article | null> => {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
        return publicData<Article>("articles/slug/" + encodeURIComponent(slug));
    },
);
export const getArticles = cache(
    async (
        page = 1,
        keyword = "",
        category = "",
        pageSize = 12,
    ): Promise<ArticleListResponse> => {
        const data = await publicData<ArticleListResponse>(
            "articles?" +
                new URLSearchParams({
                    page: String(page),
                    pageSize: String(pageSize),
                    keyword,
                    ...(category ? { categoryCode: category } : {}),
                }),
        );
        if (!data) throw Error("Content listing unavailable");
        return data;
    },
);
export function siteUrl(site: SiteConfig, path: string) {
    return new URL(path, site.publicUrl).toString();
}
