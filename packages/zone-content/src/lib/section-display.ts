import 'server-only';
import { cache } from 'react';
import { withPublicSdk } from '@mosaic-base/site-kit/server';
import type { ContentRoot } from './content-path';
import type { PublicSiteCopy, PublicSiteCopyKey } from '@mosaic-base/site-contract';

export type ArticleLayout = 'cards' | 'list' | 'compact';
const defaults: Record<ContentRoot, ArticleLayout> = { blog: 'cards', news: 'list', announcements: 'compact', article: 'cards' };
const titleKeys: Record<ContentRoot, PublicSiteCopyKey> = {
  blog: 'nav.blog', news: 'nav.news', announcements: 'nav.announcements', article: 'nav.articles',
};

export const readSections = cache(async (locale: string) => {
  const group = process.env.MOSAIC_CONTENT_SECTIONS_GROUP?.trim();
  if (!group) return {};
  // Optional presentation settings must not block published articles if unavailable.
  return (await withPublicSdk('mosaic.content.entries', sdk => sdk.getMetadata(group, { locale })).catch(() => null))?.data ?? {};
});

export function sectionDisplay(root: ContentRoot, copy: PublicSiteCopy, data: Record<string, unknown>) {
  const text = (key: string, max: number) => typeof data[key] === 'string' ? data[key].trim().slice(0, max) : undefined;
  const layout = data[root + 'Layout'];
  const category = (key: Exclude<ContentRoot, 'article'>) => {
    const configured = text(key + 'Category', 100);
    return configured || ({ blog: process.env.MOSAIC_CONTENT_BLOG_CATEGORY, news: process.env.MOSAIC_CONTENT_NEWS_CATEGORY,
      announcements: process.env.MOSAIC_CONTENT_ANNOUNCEMENTS_CATEGORY }[key] ?? '').trim();
  };
  const directory = data.articleCategories;
  const codes = Array.isArray(directory) ? directory : process.env.MOSAIC_CONTENT_ARTICLE_CATEGORIES?.trim()
    ? process.env.MOSAIC_CONTENT_ARTICLE_CATEGORIES.split(',') : [category('blog'), category('news'), category('announcements')];
  return {
    title: text(root + 'Title', 100) || copy[titleKeys[root]],
    description: text(root + 'Description', 500) || copy[`section.${root}.description`],
    layout: layout === 'cards' || layout === 'list' || layout === 'compact' ? layout : defaults[root],
    category: root === 'article' ? undefined : category(root),
    codes: [...new Set(codes.flatMap(value => typeof value === 'string' && value.trim() && value.trim().length <= 100 ? [value.trim()] : []))].slice(0, 24),
  };
}
