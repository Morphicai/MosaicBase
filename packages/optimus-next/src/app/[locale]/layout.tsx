import { notFound } from 'next/navigation';
import HtmlLangSync from '../../components/layout/HtmlLangSync';
import { isLanguageSegment } from '../../lib/locale';
import { getSite } from '../../lib/public-content';

/**
 * 语言前缀路由（`/{xx-XX}/…`）的入口：语言必须是站点启用的语言，否则 404。
 *
 * 动态段 `[locale]` 与 `products`、`docs` 等静态路由并存：静态路由优先，所以这里只会
 * 接到没有对应静态页面的一级路径。`/foo` 这样的无意义路径会走到这里，格式校验过不去，
 * 同样得到 404，而不是被当成语言。
 *
 * 启用语言取自站点配置（不带语言请求即默认语言，响应里带着完整的启用列表）。
 * 站点配置读取失败是服务故障，让它抛出而不是回答 404——见 `lib/public-content.ts`。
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
  const site = await getSite();
  if (!site.enabledLanguages.includes(locale)) notFound();

  return (
    <>
      <HtmlLangSync />
      {children}
    </>
  );
}
