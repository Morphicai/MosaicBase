import type { MetadataRoute } from 'next';
import { getAllArticles, getArticle, getLanguagesWithCopy, getSite } from '@mosaic-base/site-kit/server';
import { buildSitemap, fetchZoneRoots, type SitemapArticle } from '@mosaic-base/site-kit/server';

// 站点配置与文章每次都要现取：发布 / 撤下之后 sitemap 要跟着变。
export const dynamic = 'force-dynamic';

/** 同时在途的详情请求数：拿译文列表要逐篇读详情，限制并发，别一次把后端打满。 */
const CONCURRENCY = 8;

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        results[index] = await fn(items[index]);
      }
    }),
  );
  return results;
}

/**
 * 站点配置读不到、或文章读不全、或注册目录不可用，都让 sitemap 直接失败（5xx）而不是返回一份残缺的：
 * 抓取方会稍后重试，而一份缺了页面的 sitemap 会被当成"那些页面已经没了"。
 *
 * 成本：要知道每篇文章有哪些已发布译文，只能逐篇读详情，是 O(文章数) 个请求（并发受限）。
 * 只有一种语言时用不着译文，直接跳过。首版规模可以接受；文章多了再给 sitemap 加缓存。
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = await getSite();
  const languages = await getLanguagesWithCopy(site.enabledLanguages);
  // 注册根聚合(与导航/分发同一投影):静态页随根启停,zone 自报片段协议落地前由
  // buildSitemap 的 staticPaths 兜文档子页。目录不可用时同样让 sitemap 失败,不返回残缺。
  const zoneRoots = await fetchZoneRoots();

  const listed = (await Promise.all(languages.map((language) => getAllArticles(language)))).flat();
  const articles: SitemapArticle[] = await mapLimited(listed, CONCURRENCY, async (item) => {
    const language = item.language as string;
    const detail = languages.length > 1 ? await getArticle(item.slug, language) : null;
    return {
      language,
      slug: item.slug,
      updatedAt: item.updateDate || item.publishedAt,
      translations: detail?.translations ?? [],
    };
  });

  // `site` 是不带语言取的配置，其 language 就是站点默认语言（x-default 指向它）。
  return buildSitemap({ publicUrl: site.publicUrl, languages, articles, defaultLanguage: site.language, zoneRoots });
}
