import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { readSiteLocale, getChromeSite, getSite, withPublicSdk, cmsText, resolvePortalText } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import { numericId, type ContentRoot } from './content-path';
import { readSections, sectionDisplay } from './section-display';

export const blogPreference = cache(async () => readSiteLocale(await headers()));

export const blogCategory = () => process.env.MOSAIC_CONTENT_BLOG_CATEGORY?.trim();

export const readBlog = cache(async (entry?: string, keyword = '', page = 1, fixedLanguage?: string,
                                    root: ContentRoot = 'blog', categoryId?: string) => {
  if ((categoryId && !numericId(categoryId)) || (root !== 'blog' && entry && !numericId(entry))) return null;
  const preference = await blogPreference();
  const supported = preference.supportedLocales;
  if (fixedLanguage && !supported.includes(fixedLanguage)) return null;
  const preferred = fixedLanguage ?? (supported.includes(preference.locale) ? preference.locale : supported[0]);
  const uiLanguage = (fixedLanguage ?? preference.locale).startsWith('zh') ? 'zh-CN' : 'en-US';
  if (!preferred) throw new Error('No site content language available');
  const base = (fixedLanguage ? '/' + fixedLanguage : '') + '/' + root;
  const display = sectionDisplay(root, preferred, await readSections(preferred));
  const { category, codes, title: baseLabel, description, layout } = display;
  if (root === 'blog' && !category) throw new Error('No blog category configured');
  const languages = [...new Set([preferred, ...supported])];
  const target = await withPublicSdk('content.articles', async sdk => {
    if (root === 'article' && !entry) {
      // The directory only uses category data already exposed on published articles.
      const sections = (await Promise.all(codes.map(async code => {
        for (const language of languages) {
          const peek = await sdk.list({ categoryCode: code, categoryScope: 'exact', pageSize: 1, language });
          const found = peek.items[0]?.category;
          if (found?.code === code)
            return { id: String(found.id), code, name: found.name, description: found.description || undefined, icon: found.icon };
        }
        return null;
      }))).filter(value => value !== null);
      if (!categoryId) return { label: baseLabel, data: { kind: 'directory' as const, sections } };
      const selected = sections.find(item => item.id === categoryId);
      if (!selected) return null;
      const list = await sdk.list({ categoryCode: selected.code, categoryScope: 'exact', page, pageSize: 10, keyword, language: preferred });
      return { label: selected.name, description: selected.description, data: { kind: 'list' as const, ...list } };
    }
    if (!entry) {
      const list = category ? await sdk.list({ categoryCode: category, categoryScope: 'exact', page, pageSize: 10, keyword, language: preferred,
        ...(root !== 'blog' ? { sortBy: 'publishedAt' as const, sortOrder: 'DESC' as const } : {}) })
        : { items: [], total: 0, page, pageSize: 10, totalPages: 0 };
      return { label: baseLabel, data: { kind: 'list' as const, ...list } };
    }
    const permitted = (code?: string) => Boolean(code && (root === 'article' ? codes.includes(code) : code === category));
    if (fixedLanguage || !numericId(entry)) {
      const legacyLanguage = fixedLanguage ?? (await getSite()).language;
      const article = await sdk.getBySlug(entry, legacyLanguage);
      if (!article || !permitted(article.category?.code)) return null;
      if (!fixedLanguage) return { label: baseLabel, data: { kind: 'redirect' as const, id: article.id } };
      return { label: baseLabel, data: { kind: 'detail' as const, article, fallback: false } };
    }
    for (const language of languages) {
      const anchor = await sdk.getById(entry, language);
      if (!anchor) continue;
      if (!permitted(anchor.category?.code)) return null;
      const alternate = anchor.translations?.find(peer => peer.language === preferred);
      if (anchor.language !== preferred && alternate) {
        const peer = await sdk.getBySlug(alternate.slug, alternate.language);
        if (peer?.category?.code === anchor.category?.code && peer?.language === preferred) {
          return { label: baseLabel, data: { kind: 'detail' as const, article: peer, fallback: false } };
        }
      }
      return { label: baseLabel, data: { kind: 'detail' as const, article: anchor, fallback: anchor.language !== preferred } };
    }
    return null;
  });
  if (!target) return null;
  const { data, label } = target;
  const fallback = uiText(uiLanguage);
  const copy = resolvePortalText(await cmsText(uiLanguage), fallback);
  return {
    data, preference, uiLanguage, base, layout, description: ('description' in target ? target.description : description), listHref: base + (categoryId ? '/' + categoryId : ''),
    detailPrefix: root === 'article' ? '/article/content' : base,
    copy: { blog: baseLabel, searchPlaceholder: root === 'blog' ? copy.searchPlaceholder : uiLanguage === 'zh-CN' ? '搜索文章' : 'Search articles',
      searchButton: copy.searchButton, previous: fallback.previous, next: fallback.next, language: fallback.language },
    title: data.kind === 'detail' ? data.article.title : label,
  };
});

export const readBlogMeta = cache(async (entry?: string, fixedLanguage?: string, root: ContentRoot = 'blog', categoryId?: string) => {
  const [result, site] = await Promise.all([readBlog(entry, '', 1, fixedLanguage, root, categoryId), getChromeSite(fixedLanguage)]);
  return { result, site };
});

export function blogQuery(query: { q?: string | string[]; page?: string | string[] }) {
  const raw = typeof query.page === 'string' ? Number(query.page) : 1;
  return { keyword: typeof query.q === 'string' ? query.q.trim().slice(0, 150) : '',
    page: Number.isSafeInteger(raw) && raw > 0 ? Math.min(100000, raw) : 1 };
}
