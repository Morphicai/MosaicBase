import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ArticleContent } from '../../../../components/article';
import { getEnabledSite } from '../../../../lib/public-content';
import { buildPageMetadata } from '../../../../lib/seo';
import { uiText } from '../../../../lib/ui-text';

export const metadata: Metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" };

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

  // 调 Core preview 接口：Gateway 前缀 /api/public/articles/preview/{id}
  const apiBase = process.env.OPTIMUS_API_URL || "http://localhost:8084/api";
  const url = new URL(`${apiBase.replace(/\/$/, "")}/public/articles/preview/${encodeURIComponent(id)}`);
  url.searchParams.set("token", token);
  url.searchParams.set("language", locale);

  let article: any = null;
  let status = 500;
  try {
    const res = await fetch(url, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" } });
    status = res.status;
    if (res.ok) {
      const body = await res.json();
      article = body.data ?? null;
    }
  } catch { /* 服务故障 → 下面统一走 notFound / error */ }

  if (status === 401) notFound(); // token 无效/过期/不匹配
  if (status === 404) notFound();
  if (!article || article.status === undefined) throw new Error("预览内容暂不可用");

  const text = uiText(locale);
  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="border-b bg-amber-50 px-4 py-2 text-center text-xs text-amber-800">
        {text.previewBanner}
      </div>
      <article className="py-16 lg:py-24">
        <div className="max-w-7xl mx-auto px-6 sm:px-8 lg:px-12">
          <ArticleContent article={article} language={locale} showMeta showTags />
        </div>
      </article>
    </div>
  );
}
