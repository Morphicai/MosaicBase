import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { BlogUnavailable, BlogView } from './BlogView';
import { blogPreference, blogQuery, readBlog, readBlogMeta } from '../../lib/blog';

type Query = { q?: string | string[]; page?: string | string[] };
export async function renderBlog(query: Query, entry?: string, fixedLanguage?: string) {
  const { keyword, page } = blogQuery(query);
  let result;
  try {
    result = await readBlog(entry, keyword, page, fixedLanguage);
  } catch {
    return <BlogUnavailable language={fixedLanguage ?? (await blogPreference()).locale} />;
  }
  if (!result) notFound();
  if (result.data.kind === 'redirect') {
    const params = new URLSearchParams({ ...(keyword ? { q: keyword } : {}), ...(page !== 1 ? { page: String(page) } : {}) });
    redirect('/blog/' + result.data.id + (params.size ? '?' + params : ''));
  }
  return <BlogView key={JSON.stringify([entry, keyword, page, fixedLanguage])} initial={result} keyword={keyword} fixedLanguage={fixedLanguage} />;
}

export async function blogMetadata(query: Query, entry?: string, fixedLanguage?: string): Promise<Metadata> {
  try {
    const { result, site } = await readBlogMeta(entry, fixedLanguage);
    if (!result || result.data.kind === 'redirect') return { robots: { index: false } };
    const path = (fixedLanguage ? '/' + fixedLanguage : '') + '/blog' + (entry ? '/' + encodeURIComponent(entry) : '');
    const canonical = site ? new URL(path, site.publicUrl).href : path;
    const article = result.data.kind === 'detail' ? result.data.article : undefined;
    return { title: article?.seoTitle || result.title, description: article?.seoDescription || article?.summary || site?.description,
      alternates: { canonical }, ...(blogQuery(query).keyword ? { robots: { index: false, follow: true } } : {}),
      openGraph: { type: article ? 'article' : 'website', title: result.title, url: canonical } };
  } catch {
    return { robots: { index: false } };
  }
}
