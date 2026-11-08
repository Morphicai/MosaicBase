import type { MetadataRoute } from 'next';
import { isPrivatePath } from './private-paths';

/**
 * sitemap 条目的生成（纯函数；取数在 `app/sitemap.ts`）。
 *
 * 只列真实可访问、可索引的页面：
 * - 内容页面（首页、博客列表、文章）按语言前缀展开，且只含**有文案的语言**；
 * - 每条带 hreflang，声明其他语言里对应的页面。文章的对应页面是已发布译文**各自的 slug**，
 *   不是同一个 slug 套上另一种语言；没有已发布译文就不声明；
 * - 每组 alternates 在默认语言的页面存在时附带 `x-default` 指向它，不存在就不写；
 * - 不含语言前缀的静态页（见 `STATIC_PATHS`）照常列出，不带 alternates。
 */

/** 本站自带的模板页，没有译文、不带语言前缀；页头固定链接到它们，所以照常进 sitemap。不含 `/news`（已删除）。 */
export const STATIC_PATHS = [
  '/products',
  '/pricing',
  '/use-cases',
  '/docs',
  '/docs/getting-started',
  '/docs/installation',
  '/docs/concepts',
  '/docs/api/auth',
  '/docs/api/users',
  '/docs/api/data',
  '/docs/api/errors',
  '/docs/guides/security',
  '/docs/guides/performance',
  '/docs/guides/deployment',
  '/docs/guides/best-practices',
  '/docs/examples/basic',
  '/docs/examples/advanced',
  '/docs/examples/integrations',
];

export interface SitemapArticle {
  language: string;
  slug: string;
  /** 最近更新时间（ISO 字符串）；缺省或无法解析就不写 lastModified。 */
  updatedAt?: string;
  /** 其他语言下已发布的译文。 */
  translations: { language: string; slug: string }[];
}

export interface SitemapInput {
  /** 站点公开地址（来自站点配置），可带末尾斜杠。 */
  publicUrl: string;
  /** 有文案、对外提供服务的语言。 */
  languages: string[];
  articles: SitemapArticle[];
  /** 站点默认语言：用于 `x-default`。不给就不写 `x-default`。 */
  defaultLanguage?: string;
  staticPaths?: string[];
  /**
   * 注册投影里"公开入口"的命名空间根（导航同源,如 `/docs`、`/products`）。
   * 给定后:静态页按根启停联动——根未注册,根与其子页都不列;新注册的根自动补列。
   * 不给则退回旧行为(staticPaths 照单全收),便于纯函数单测。
   * `/blog` 与私有/调试图径在内部剔除:前者按语言前缀已列,后者 robots 屏蔽、不进 sitemap。
   */
  zoneRoots?: string[];
}

/** slug 可能已被百分号编码，也可能没有；统一成编码一次。 */
function encodeSlug(slug: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(slug));
  } catch {
    return encodeURIComponent(slug);
  }
}

export function buildSitemap({ publicUrl, languages, articles, defaultLanguage, staticPaths = STATIC_PATHS, zoneRoots }: SitemapInput): MetadataRoute.Sitemap {
  const origin = publicUrl.replace(/\/+$/, '');
  const served = new Set(languages);
  const seen = new Set<string>();
  const entries: MetadataRoute.Sitemap = [];

  // 注册根聚合:静态页按根启停(根未注册,根与其子页都不列;新注册的根自动补列)。
  // `/blog` 与私有/调试图径不进 sitemap——前者按语言前缀已列,后者 robots 屏蔽。
  let effectiveStaticPaths = staticPaths;
  if (zoneRoots) {
    const roots = zoneRoots.filter((root) => root && root !== '/blog' && !isPrivatePath(root));
    const rootOf = (path: string) => `/${path.split('/')[1] ?? ''}`;
    effectiveStaticPaths = [
      ...roots,
      ...staticPaths.filter((path) => roots.includes(rootOf(path))),
    ];
  }

  const add = (entry: MetadataRoute.Sitemap[number]) => {
    if (seen.has(entry.url)) return;
    seen.add(entry.url);
    entries.push(entry);
  };

  /** 一组 alternates；默认语言在组内时附带 `x-default` 指向它。 */
  const group = (urlByLanguage: Record<string, string>): Record<string, string> => ({
    ...urlByLanguage,
    ...(defaultLanguage && urlByLanguage[defaultLanguage] ? { 'x-default': urlByLanguage[defaultLanguage] } : {}),
  });

  // 首页与博客列表：每个有文案的语言一条，互相声明。
  for (const language of languages) {
    for (const path of ['', '/blog']) {
      add({
        url: `${origin}/${language}${path}`,
        changeFrequency: 'daily',
        priority: path === '' ? 1 : 0.8,
        ...(languages.length > 1
          ? { alternates: { languages: group(Object.fromEntries(languages.map((l) => [l, `${origin}/${l}${path}`]))) } }
          : {}),
      });
    }
  }

  for (const article of articles) {
    if (!served.has(article.language)) continue;
    const own = `${origin}/${article.language}/blog/${encodeSlug(article.slug)}`;
    // 只声明确实已发布、且站点仍对外服务的语言的译文。
    const translations = article.translations.filter((t) => served.has(t.language) && t.language !== article.language);
    const updated = article.updatedAt ? new Date(article.updatedAt) : undefined;
    add({
      url: own,
      ...(updated && !Number.isNaN(updated.getTime()) ? { lastModified: updated } : {}),
      changeFrequency: 'weekly',
      priority: 0.7,
      ...(translations.length > 0
        ? {
            alternates: {
              languages: group({
                [article.language]: own,
                ...Object.fromEntries(
                  translations.map((t) => [t.language, `${origin}/${t.language}/blog/${encodeSlug(t.slug)}`]),
                ),
              }),
            },
          }
        : {}),
    });
  }

  for (const path of effectiveStaticPaths) {
    add({
      url: `${origin}${path}`,
      changeFrequency: 'weekly',
      priority: 0.7,
    });
  }

  return entries;
}
