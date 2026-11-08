import type { Metadata } from 'next';
import Link from 'next/link';
import { ArticleList } from '../../../components/article';
import { localHref } from '@mosaic-base/site-kit';
import { cmsText, resolvePortalText } from '@mosaic-base/site-kit/server';
import { getArticles, getDefaultLanguage, getEnabledSite, getLanguagesWithCopy, getSite } from '@mosaic-base/site-kit/server';
import { buildPageMetadata } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';

const PAGE_SIZE = 12;

type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** 搜索词：去首尾空白、限 100 字，空串当作没有搜索。 */
const keywordOf = (value: string | string[] | undefined) => (first(value) ?? '').trim().slice(0, 100) || undefined;

/** 非数字、小于 1 的页码一律当作第 1 页，不让一个畸形查询串变成服务端错误。 */
function pageNumber(value: string | string[] | undefined): number {
  const parsed = Number.parseInt(first(value) ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

/** 页面标题：优先用运营者在导航里给博客起的名字。 */
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}): Promise<Metadata> {
  const { locale } = await params;
  const query = await searchParams;
  const site = await getEnabledSite(locale);
  if (!site) return {};
  const page = pageNumber(query.page);
  const category = first(query.category) || undefined;
  const keyword = keywordOf(query.keyword);

  // canonical 自引用并带上页码与分类；hreflang 只给第 1 页、不带筛选的列表——
  // 另一种语言里没有"第 2 页""同一分类"的对应关系。
  // 搜索结果页能访问但不进索引，canonical 指回不带搜索词的列表，免得每个搜索词都成一个页面。
  const search = new URLSearchParams();
  if (!keyword && page > 1) search.set('page', String(page));
  if (category) search.set('category', category);
  const suffix = search.toString();
  const plain = !suffix;
  const languages = plain && !site.copyMissing
    ? (await getLanguagesWithCopy(site.enabledLanguages)).map((language) => ({ language, path: '/blog' }))
    : [];

  return buildPageMetadata({
    site,
    locale,
    path: `/blog${suffix ? `?${suffix}` : ''}`,
    languages,
    defaultLanguage: languages.length > 0 ? await getDefaultLanguage() : undefined,
    title: uiText(locale).blog,
    noindex: Boolean(keyword),
  });
}

/**
 * 博客列表：服务端渲染，只列出当前语言下已发布的文章。
 * 某语言下没有文章就显示该语言的空状态，不拿另一种语言的文章充数。
 * 翻页是普通链接（`?page=`），不依赖脚本。
 */
export default async function BlogPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<SearchParams>;
}) {
  const { locale } = await params;
  const query = await searchParams;
  const page = pageNumber(query.page);
  const category = first(query.category) || undefined;
  const keyword = keywordOf(query.keyword);

  const [site, result, cms] = await Promise.all([
    getSite(locale),
    getArticles({ page, pageSize: PAGE_SIZE, categoryCode: category, keyword, language: locale }),
    cmsText(locale),
  ]);
  const portal = resolvePortalText(cms, uiText(locale));
  const title = uiText(locale).blog;

  const pageHref = (target: number) => {
    const search = new URLSearchParams();
    if (target > 1) search.set('page', String(target));
    if (category) search.set('category', category);
    if (keyword) search.set('keyword', keyword);
    const suffix = search.toString();
    return localHref(`/blog${suffix ? `?${suffix}` : ''}`, locale);
  };
  const clearHref = localHref(`/blog${category ? `?category=${encodeURIComponent(category)}` : ''}`, locale);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <section className="relative overflow-hidden bg-gradient-to-br from-[#f5f7ff] via-[#faf6ff] to-[#fff8f5] py-20">
        <div className="absolute inset-0 overflow-hidden pointer-events-none">
          <div className="absolute top-10 left-10 w-64 h-64 bg-blue-100/30 rounded-full blur-3xl"></div>
          <div className="absolute bottom-10 right-10 w-80 h-80 bg-purple-100/20 rounded-full blur-3xl"></div>
        </div>
        <div className="relative max-w-7xl mx-auto px-6 sm:px-8 lg:px-12">
          <div className="text-center max-w-3xl mx-auto">
            <h1 className="text-5xl lg:text-6xl font-bold text-black leading-tight">{title}</h1>
          </div>
        </div>
      </section>

      <section className="py-16 lg:py-24">
        <div className="max-w-7xl mx-auto px-6 sm:px-8 lg:px-12">
          {/* 搜索是普通的 GET 表单，不依赖脚本；换了搜索词就回到第 1 页。 */}
          <form action={localHref('/blog', locale)} method="get" role="search" className="mb-10 flex flex-wrap items-center gap-3">
            {category ? <input type="hidden" name="category" value={category} /> : null}
            <input
              type="search"
              name="keyword"
              defaultValue={keyword ?? ''}
              maxLength={100}
              placeholder={portal.searchPlaceholder}
              aria-label={portal.searchPlaceholder}
              className="w-full sm:w-80 rounded-lg border border-neutral-300 px-4 py-2 text-neutral-900 placeholder:text-neutral-400 focus:outline-none focus:ring-2 focus:ring-[#3576f6]"
            />
            <button type="submit" className="rounded-lg bg-black px-5 py-2 text-white hover:bg-neutral-800 transition-colors">{portal.searchButton}</button>
            {keyword ? <Link href={clearHref} className="text-sm text-neutral-600 hover:text-black underline underline-offset-4">{portal.clearSearch}</Link> : null}
          </form>

          <ArticleList
            articles={result.items}
            language={locale}
            layout="grid"
            columns={3}
            showImage
            showAuthor
            showCategory
            showDate
            emptyMessage={keyword ? portal.noMatches(keyword) : portal.emptyArticles}
          />

          {result.totalPages > 1 && (
            <nav className="mt-16 flex items-center justify-center gap-4" aria-label={title}>
              {page > 1 ? (
                <Link
                  href={pageHref(page - 1)}
                  rel="prev"
                  className="px-4 py-2 rounded-lg border border-neutral-300 text-neutral-700 hover:bg-neutral-50 transition-colors"
                >
                  {uiText(locale).previous}
                </Link>
              ) : null}
              <span className="text-sm text-neutral-600">{uiText(locale).pageOf(result.page, result.totalPages)}</span>
              {page < result.totalPages ? (
                <Link
                  href={pageHref(page + 1)}
                  rel="next"
                  className="px-4 py-2 rounded-lg border border-neutral-300 text-neutral-700 hover:bg-neutral-50 transition-colors"
                >
                  {uiText(locale).next}
                </Link>
              ) : null}
            </nav>
          )}
        </div>
      </section>
    </div>
  );
}
