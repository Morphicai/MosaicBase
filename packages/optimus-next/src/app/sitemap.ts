import type { MetadataRoute } from "next";
import { getArticles, getSite, siteUrl } from "../lib/public-content";
import { DEFAULT_LANGUAGE } from "../lib/locale";
export const dynamic = "force-dynamic";

/**
 * 按语言遍历已发布内容的站点地图（任务 5.5）。
 *
 * 两种语言各出各自的地址——**未发布的译文不进站点地图**：`getArticles` 走的
 * 是公开接口，它按语言过滤且只返回已发布内容，所以某语言没有译文时那一轮
 * 循环自然不产出条目，不需要在提示层再判断一次。
 *
 * 每种语言都带 `alternates.languages`：同一逻辑页面的各语言地址互为对应，
 * 但只列**该语言下确实取到**的地址，不列出会 404 的语言。
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const site = await getSite(DEFAULT_LANGUAGE);
    const languages = site.enabledLanguages.length
        ? site.enabledLanguages
        : [DEFAULT_LANGUAGE];

    const staticPaths = ["", "/blog"];
    /** slug -> { language: url }，用于把同一篇译文的各语言地址收在一组。 */
    const articleGroups = new Map<string, { url: string; language: string; lastModified?: Date }[]>();
    const staticGroups: Record<string, { url: string; language: string }[]> = {};

    const result: MetadataRoute.Sitemap = [];

    for (const language of languages) {
        for (const path of staticPaths) {
            const url = siteUrl(site, `/${language}${path}`);
            result.push({ url, changeFrequency: "daily", priority: path ? 0.8 : 1 });
            (staticGroups[path] ||= []).push({ url, language });
        }
        for (let page = 1; ; page += 1) {
            const articles = await getArticles(page, "", "", 100, language);
            for (const article of articles.items) {
                const url = siteUrl(site, `/${language}/blog/${article.slug}`);
                const lastModified = article.publishedAt
                    ? new Date(article.publishedAt)
                    : undefined;
                result.push({
                    url,
                    lastModified,
                    changeFrequency: "weekly",
                    priority: 0.7,
                });
                // slug 相同的译文互为对应地址；slug 不同的无法从列表接口推断
                // 对应关系，因此各自成组（宁可少声明，也不声明错的对应关系）。
                const group = articleGroups.get(article.slug) || [];
                group.push({ url, language, lastModified });
                articleGroups.set(article.slug, group);
            }
            if (page >= articles.totalPages) break;
        }
    }

    // 补上 hreflang 关系：只有该组里存在两种以上语言时才需要声明。
    // 先建 url -> 组 的索引，避免对每个条目线性扫全部组。
    const groupByUrl = new Map<string, { url: string; language: string }[]>();
    for (const group of [
        ...Object.values(staticGroups),
        ...articleGroups.values(),
    ]) {
        if (group.length < 2) continue;
        for (const item of group) groupByUrl.set(item.url, group);
    }
    for (const entry of result) {
        const group = groupByUrl.get(entry.url);
        if (!group) continue;
        entry.alternates = {
            languages: group.reduce<Record<string, string>>(
                (accumulator, item) => {
                    accumulator[item.language] = item.url;
                    return accumulator;
                },
                {},
            ),
        };
    }

    return result;
}
