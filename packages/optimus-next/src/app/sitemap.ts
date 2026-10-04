import type { MetadataRoute } from "next";
import { getArticles, getSite, siteUrl } from "../lib/public-content";
export const dynamic = "force-dynamic";
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
    const site = await getSite(),
        result: MetadataRoute.Sitemap = [
            { url: site.publicUrl, changeFrequency: "daily", priority: 1 },
            {
                url: siteUrl(site, "/blog"),
                changeFrequency: "daily",
                priority: 0.8,
            },
        ];
    for (let page = 1; ; page++) {
        const articles = await getArticles(page, "", "", 100);
        for (const article of articles.items)
            result.push({
                url: siteUrl(site, "/blog/" + article.slug),
                lastModified: article.publishedAt
                    ? new Date(article.publishedAt)
                    : undefined,
                changeFrequency: "weekly",
                priority: 0.7,
            });
        if (page >= articles.totalPages) break;
    }
    return result;
}
