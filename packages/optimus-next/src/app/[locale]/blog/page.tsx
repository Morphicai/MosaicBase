import type { Metadata } from 'next';
import Link from 'next/link';
import { ArticleList } from '../../../components/article';
import { localHref } from '../../../lib/locale';
import { getArticles, getDefaultLanguage, getEnabledSite, getLanguagesWithCopy, getSite } from '../../../lib/public-content';
import { buildPageMetadata } from '../../../lib/seo';
import { uiText } from '../../../lib/ui-text';

const PAGE_SIZE = 12;

type SearchParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** 非数字、小于 1 的页码一律当作第 1 页，不让一个畸形查询串变成服务端错误。 */
function pageNumber(value: string | string[] | undefined): number {
  const parsed = Number.parseInt(first(value) ?? '', 10);
  return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1;
}

/** 页面标题：优先用运营者在导航里给博客起的名字。 */
const blogTitle = (navigation: { label: string; href: string }[], fallback: string) =>
  navigation.find((link) => link.href === '/blog')?.label || fallback;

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

  // canonical 自引用并带上页码与分类；hreflang 只给第 1 页、不带筛选的列表——
  // 另一种语言里没有"第 2 页""同一分类"的对应关系。
  const search = new URLSearchParams();
  if (page > 1) search.set('page', String(page));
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
    title: blogTitle(site.navigation, uiText(locale).blog),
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

  const [site, result] = await Promise.all([
    getSite(locale),
    getArticles({ page, pageSize: PAGE_SIZE, categoryCode: category, language: locale }),
  ]);
  const text = uiText(locale);
  const title = blogTitle(site.navigation, text.blog);

  const pageHref = (target: number) => {
    const search = new URLSearchParams();
    if (target > 1) search.set('page', String(target));
    if (category) search.set('category', category);
    const suffix = search.toString();
    return localHref(`/blog${suffix ? `?${suffix}` : ''}`, locale);
  };

  return (
    <div className="min-h-screen bg-white">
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
          <ArticleList
            articles={result.items}
            language={locale}
            layout="grid"
            columns={3}
            showImage
            showAuthor
            showCategory
            showDate
            emptyMessage={text.emptyArticles}
          />

          {result.totalPages > 1 && (
            <nav className="mt-16 flex items-center justify-center gap-4" aria-label={title}>
              {page > 1 ? (
                <Link
                  href={pageHref(page - 1)}
                  rel="prev"
                  className="px-4 py-2 rounded-lg border border-neutral-300 text-neutral-700 hover:bg-neutral-50 transition-colors"
                >
                  {text.previous}
                </Link>
              ) : null}
              <span className="text-sm text-neutral-600">{text.pageOf(result.page, result.totalPages)}</span>
              {page < result.totalPages ? (
                <Link
                  href={pageHref(page + 1)}
                  rel="next"
                  className="px-4 py-2 rounded-lg border border-neutral-300 text-neutral-700 hover:bg-neutral-50 transition-colors"
                >
                  {text.next}
                </Link>
              ) : null}
            </nav>
          )}
        </div>
      </section>
    </div>
  );
}
