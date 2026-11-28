import { withPublicSdk } from '@mosaic-base/site-kit/server';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArticleContent } from '@/components/article/ArticleContent';
import { getEnabledSite } from '@mosaic-base/site-kit/server';
import { buildPageMetadata } from '@mosaic-base/site-kit/server';
import { uiText } from '@mosaic-base/site-kit';

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };
export const dynamic = 'force-dynamic';

/**
 * 授权预览页：草稿/当前版本（M4）。
 * /preview/{id}?token={hmac} — token 由 mosaic-admin BFF 签发，过期 1 小时。
 * 匿名访问/未带 token：404（不进入索引）；token 错误或过期：401。
 * 与已发布版本共用 ArticleContent 渲染，避免前后台两套实现漂移。
 */
export default async function PreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { locale, id } = await params;
  const { token } = await searchParams;
  if (!token) notFound();

  const site = await getEnabledSite(locale);
  if (!site) notFound();

  const text = uiText(locale);
  const article = await withPublicSdk('content.articles', sdk => sdk.getPreview(id, token, locale)).catch(error => {
    if ((error as { status?: number }).status === 410) return 'removed' as const;
    throw error;
  });
  if (!article) notFound();
  if (article === 'removed') return <main className="mx-auto max-w-2xl px-6 py-24"><p role="status" className="text-sm text-muted-foreground">{text.previewRemoved}</p></main>;

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="border-b bg-amber-50 px-4 py-2 text-center text-xs text-amber-800">
        {text.previewBanner}
      </div>
      <article className="py-16 lg:py-24" lang={article.language} dir="auto">
        <div className="max-w-7xl mx-auto px-6 sm:px-8 lg:px-12">
          <ArticleContent article={article} language={locale} showMeta showTags />
        </div>
      </article>
    </div>
  );
}
