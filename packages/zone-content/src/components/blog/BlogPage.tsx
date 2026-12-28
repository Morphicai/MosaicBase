import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import type { ContentRoot } from '../../lib/content-path';
import { BlogUnavailable, BlogView } from './BlogView';
import { blogMount, blogPreference, blogQuery, readBlog, readBlogMeta } from '../../lib/blog';
import { publicSiteText } from '@mosaic-base/site-kit/server';

export type Query = { q?: string | string[]; page?: string | string[] };
export async function renderBlog(query: Query, entry?: string, fixedLanguage?: string, root: ContentRoot = 'blog', categoryId?: string) {
  const { keyword, page } = blogQuery(query);
  let result;
  try {
    result = await readBlog(entry, keyword, page, fixedLanguage, root, categoryId);
  } catch {
    return <BlogUnavailable copy={await publicSiteText(fixedLanguage ?? (await blogPreference()).locale)} />;
  }
  if (!result) notFound();
  if (result.data.kind === 'redirect') {
    const params = new URLSearchParams({ ...(keyword ? { q: keyword } : {}), ...(page !== 1 ? { page: String(page) } : {}) });
    const path = result.detailPrefix + '/' + result.data.id + (params.size ? '?' + params : '');
    const mount = await blogMount();
    redirect(mount ? new URL(path, mount.origin).href : path);
  }
  return <BlogView initial={result} keyword={keyword} fixedLanguage={fixedLanguage} />;
}

export async function blogMetadata(query: Query, entry?: string, fixedLanguage?: string, root: ContentRoot = 'blog', categoryId?: string): Promise<Metadata> {
  try {
    const { result, site } = await readBlogMeta(entry, fixedLanguage, root, categoryId);
    if (!result || result.data.kind === 'redirect') return { robots: { index: false } };
    const path = result.detailHref ?? result.listHref;
    const origin = (await blogMount())?.origin ?? site?.publicUrl;
    const canonical = origin ? new URL(path, origin).href : path;
    const article = result.data.kind === 'detail' ? result.data.article : undefined;
    return { title: article?.seoTitle || result.title, description: article?.seoDescription || article?.summary || site?.description,
      alternates: { canonical }, ...(blogQuery(query).keyword ? { robots: { index: false, follow: true } } : {}),
      openGraph: { type: article ? 'article' : 'website', title: result.title, url: canonical } };
  } catch {
    return { robots: { index: false } };
  }
}
