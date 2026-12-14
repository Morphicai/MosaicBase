import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { readSiteLocale, getChromeSite, fetchZoneNav, fetchSiteMenu, getDefaultLanguage, getSite, publicSiteText, withPublicSdk } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';
import { localizedCategory } from '@mosaic-base/site-contract';
import type { Article } from '@mosaic-base/client-sdk';
import { numericId, type ContentRoot } from './content-path';
import { readSections, sectionDisplay } from './section-display';

export const blogPreference = cache(async () => readSiteLocale(await headers()));

export const readContentChrome = cache(async (fixedLanguage?: string) => {
  const preference = await blogPreference();
  const language = fixedLanguage ?? preference.locale;
  const [site, copy, menu] = await Promise.all([
    getChromeSite(language),
    publicSiteText(language),
    fetchSiteMenu(language).catch(() => null),
  ]);
  const nav = await fetchZoneNav(uiText(language), copy, language).catch(() => []);
  return { site, nav, menu, preference, language, copy };
});

export const blogCategory = () => process.env.MOSAIC_CONTENT_BLOG_CATEGORY?.trim();

export const readBlog = cache(async (entry?: string, keyword = '', page = 1, fixedLanguage?: string,
                                    root: ContentRoot = 'blog', categoryId?: string, sortByPublication = false) => {
  if ((categoryId && !numericId(categoryId)) || (root !== 'blog' && entry && !numericId(entry))) return null;
  const preference = await blogPreference();
  const supported = preference.supportedLocales;
  if (fixedLanguage && !supported.includes(fixedLanguage)) return null;
  const preferred = fixedLanguage ?? (supported.includes(preference.locale) ? preference.locale : supported[0]);
  if (!preferred) throw new Error('No site content language available');
  const base = (fixedLanguage ? '/' + fixedLanguage : '') + '/' + root;
  const [copy, sections, defaultLanguage] = await Promise.all([
    publicSiteText(preferred), readSections(preferred), getDefaultLanguage().catch(() => 'en-US'),
  ]);
  const localizeArticle = <T extends Article>(article: T): T => article.category
    ? { ...article, category: localizedCategory(article.category, preferred, defaultLanguage) }
    : article;
  const display = sectionDisplay(root, copy, sections);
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
          if (found?.code === code) {
            const localized = localizedCategory(found, preferred, defaultLanguage);
            return { id: String(found.id), code, name: localized.name, description: localized.description || undefined, icon: found.icon };
          }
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
        ...(root !== 'blog' || sortByPublication ? { sortBy: 'publishedAt' as const, sortOrder: 'DESC' as const } : {}) })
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
  const { data: resource, label } = target;
  const data = resource.kind === 'detail' ? { ...resource, article: localizeArticle(resource.article) }
    : resource.kind === 'list' ? { ...resource, items: resource.items.map(localizeArticle) }
      : resource;
  return {
    data, preference, base, layout, description: ('description' in target ? target.description : description), listHref: base + (categoryId ? '/' + categoryId : ''),
    detailPrefix: root === 'article' ? '/article/content' : base,
    copy, sectionLabel: baseLabel,
    title: data.kind === 'detail' ? data.article.title : label,
  };
});

export const readBlogMeta = cache(async (entry?: string, fixedLanguage?: string, root: ContentRoot = 'blog', categoryId?: string) => {
  const [result, site] = await Promise.all([readBlog(entry, '', 1, fixedLanguage, root, categoryId), getChromeSite(fixedLanguage)]);
  return { result, site };
});

export type ContentView = NonNullable<Awaited<ReturnType<typeof readBlog>>>;
export type ContentChrome = Awaited<ReturnType<typeof readContentChrome>>;

export function blogQuery(query: { q?: string | string[]; page?: string | string[] }) {
  const raw = typeof query.page === 'string' ? Number(query.page) : 1;
  return { keyword: typeof query.q === 'string' ? query.q.trim().slice(0, 150) : '',
    page: Number.isSafeInteger(raw) && raw > 0 ? Math.min(100000, raw) : 1 };
}
