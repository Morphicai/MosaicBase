import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { readSiteLocale, getChromeSite, getSite, withPublicSdk, cmsText, resolvePortalText } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';

export const blogPreference = cache(async () => readSiteLocale(await headers()));
export const blogCategory = () => process.env.MOSAIC_CONTENT_BLOG_CATEGORY?.trim();
export const blogId = (entry: string) => /^[1-9]\d{0,15}$/.test(entry) && Number.isSafeInteger(Number(entry));

export const readBlog = cache(async (entry?: string, keyword = '', page = 1, fixedLanguage?: string) => {
  const category = blogCategory();
  if (!category) throw new Error('No blog category configured');
  const preference = await blogPreference();
  const supported = preference.supportedLocales;
  if (fixedLanguage && !supported.includes(fixedLanguage)) return null;
  const preferred = fixedLanguage ?? (supported.includes(preference.locale) ? preference.locale : supported[0]);
  const uiLanguage = (fixedLanguage ?? preference.locale).startsWith('zh') ? 'zh-CN' : 'en-US';
  if (!preferred) throw new Error('No site content language available');
  const data = await withPublicSdk('content.articles', async sdk => {
    if (!entry) {
      const list = await sdk.list({ categoryCode: category, categoryScope: 'exact', page, pageSize: 10, keyword, language: preferred });
      return { kind: 'list' as const, ...list };
    }
    if (fixedLanguage || !blogId(entry)) {
      const legacyLanguage = fixedLanguage ?? (await getSite()).language;
      const article = await sdk.getBySlug(entry, legacyLanguage);
      if (article?.category?.code !== category) return null;
      if (!fixedLanguage) return { kind: 'redirect' as const, id: article.id };
      return { kind: 'detail' as const, article, fallback: false };
    }
    for (const language of [...new Set([preferred, ...supported])]) {
      const anchor = await sdk.getById(entry, language);
      if (!anchor) continue;
      if (anchor.category?.code !== category) return null;
      const alternate = anchor.translations?.find(peer => peer.language === preferred);
      if (anchor.language !== preferred && alternate) {
        const peer = await sdk.getBySlug(alternate.slug, alternate.language);
        if (peer?.category?.code === category && peer.language === preferred) {
          return { kind: 'detail' as const, article: peer, fallback: false };
        }
      }
      return { kind: 'detail' as const, article: anchor, fallback: anchor.language !== preferred };
    }
    return null;
  });
  if (!data) return null;
  const fallback = uiText(uiLanguage);
  const copy = resolvePortalText(await cmsText(uiLanguage), fallback);
  return { data, preference, uiLanguage, copy: { blog: fallback.blog, searchPlaceholder: copy.searchPlaceholder,
    searchButton: copy.searchButton, previous: fallback.previous, next: fallback.next, language: fallback.language },
    title: data.kind === 'detail' ? data.article.title : fallback.blog };
});

export const readBlogMeta = cache(async (entry?: string, fixedLanguage?: string) => {
  const [result, site] = await Promise.all([readBlog(entry, '', 1, fixedLanguage), getChromeSite(fixedLanguage)]);
  return { result, site };
});

export function blogQuery(query: { q?: string | string[]; page?: string | string[] }) {
  const raw = typeof query.page === 'string' ? Number(query.page) : 1;
  return { keyword: typeof query.q === 'string' ? query.q.trim().slice(0, 150) : '',
    page: Number.isSafeInteger(raw) && raw > 0 ? Math.min(100000, raw) : 1 };
}
