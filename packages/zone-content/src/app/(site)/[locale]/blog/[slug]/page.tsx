import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArticleContent } from '@/components/article';
import { AppLink, LanguageAlternates } from '@mosaic-base/site-kit/ui';
import { localHref, nativeLanguageName } from '@mosaic-base/site-kit';
import { getArticle, getDefaultLanguage, getEnabledSite } from '@mosaic-base/site-kit/server';
import { buildPageMetadata } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale, slug } = await params;
  // 语言没启用、文章不存在：页面自己会 notFound()，元信息不要先抛出。
  const site = await getEnabledSite(locale);
  if (!site) return {};
  const article = await getArticle(slug, locale);
  if (!article) return {};

  // hreflang：自己加上后端给出的"已发布译文"，各用自己的 slug；未发布的不会在这里。
  const own = `/blog/${encodeURIComponent(article.slug)}`;
  const languages = [
    { language: locale, path: own },
    ...(article.translations ?? []).map((t) => ({ language: t.language, path: `/blog/${encodeURIComponent(t.slug)}` })),
  ];
  return buildPageMetadata({
    site,
    locale,
    path: own,
    languages: languages.length > 1 ? languages : [],
    // x-default 只在默认语言的版本（当前这篇或已发布译文）存在时才声明，见 buildPageMetadata。
    defaultLanguage: languages.length > 1 ? await getDefaultLanguage() : undefined,
    title: article.seoTitle || article.title,
    description: article.seoDescription || article.summary || undefined,
    image: article.coverImages?.[0] || article.coverImage || undefined,
    type: 'article',
  });
}

/**
 * 博客详情：只按 slug 读取，不再有"数字 ID 兜底"。
 *
 * 文章不存在、已撤下、或该语言下没有这篇译文，都是真实的 404；只有内容服务故障才会让
 * `getArticle` 抛出，落到 `app/error.tsx`——不会把一次故障渲染成"文章不存在"。
 */
export default async function BlogDetailPage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale, slug } = await params;
  const article = await getArticle(slug, locale);
  if (!article) notFound();
  const text = uiText(locale);

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* 把各语言译文的 slug 登记给页头的语言切换：切换链到译文自己的 URL，没有译文的语言隐藏 */}
      <LanguageAlternates current={locale} slug={article.slug} translations={article.translations ?? []} />
      <article className="py-16 lg:py-24">
        <div className="max-w-7xl mx-auto px-6 sm:px-8 lg:px-12">
          <ArticleContent article={article} language={locale} showMeta showTags />
        </div>
      </article>

      <div className="py-8 border-t border-neutral-200">
        <div className="max-w-7xl mx-auto px-6 sm:px-8 lg:px-12 space-y-6">
          {/* 译文的 slug 不要求相同，所以链接用后端给出的每个译文自己的 slug */}
          {article.translations && article.translations.length > 0 && (
            <nav aria-label={text.alsoAvailableIn} className="flex flex-wrap items-center gap-3 text-sm text-neutral-600">
              <span>{text.alsoAvailableIn}:</span>
              {article.translations.map((translation) => (
                <AppLink
                  key={translation.language}
                  href={localHref(`/blog/${encodeURIComponent(translation.slug)}`, translation.language)}
                  hrefLang={translation.language}
                  lang={translation.language}
                  className="text-primary-600 hover:text-primary-700 font-medium"
                >
                  {nativeLanguageName(translation.language)}
                </AppLink>
              ))}
            </nav>
          )}
          <AppLink
            href={localHref('/blog', locale)}
            className="inline-flex items-center text-primary-600 hover:text-primary-700 font-medium transition-colors"
          >
            <svg className="w-5 h-5 mr-2" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
            {text.backToBlog}
          </AppLink>
        </div>
      </div>
    </div>
  );
}
