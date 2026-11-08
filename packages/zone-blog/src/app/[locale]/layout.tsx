import { notFound } from 'next/navigation';
import { HtmlLangSync } from '@mosaic-base/site-kit/ui';
import { isLanguageSegment } from '@mosaic-base/site-kit';
import { getSite, PublicContentError } from '@mosaic-base/site-kit/server';

/**
 * 语言前缀路由（`/{xx-XX}/…`）的入口：语言必须是站点启用的语言，否则 404。
 *
 * 动态段 `[locale]` 与 `products`、`docs` 等静态路由并存：静态路由优先，所以这里只会
 * 接到没有对应静态页面的一级路径。`/foo` 这样的无意义路径会走到这里，格式校验过不去，
 * 同样得到 404，而不是被当成语言。
 *
 * 是否启用由后端裁决：请求某语言的站点配置，未启用的语言后端回 400。这里只把这一种
 * 情形当作 404；其余失败（连不上、5xx、响应不合契约）是服务故障，原样抛出——
 * 见 `lib/public-content.ts`。页面随后用同一个参数再取站点配置，同一次渲染内共享缓存。
 */
export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLanguageSegment(locale)) notFound();
  try {
    await getSite(locale);
  } catch (error) {
    if (error instanceof PublicContentError && error.status === 400) notFound();
    throw error;
  }

  return (
    <>
      <HtmlLangSync />
      {children}
    </>
  );
}
