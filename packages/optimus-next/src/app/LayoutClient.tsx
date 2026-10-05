'use client';

import { usePathname } from 'next/navigation';
import { localeFromPathname } from '../lib/locale';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';
import HtmlLang from '../components/layout/HtmlLang';

export default function LayoutClient({
  children,
  site,
  language,
}: {
  children: React.ReactNode;
  site: import("@optimus/site-contract").ResolvedSiteConfig;
  /** 当前语言；站内导航据此补语言段。 */
  language: string;
}) {
  const pathname = usePathname();
  // 语言切换需要「去掉语言前缀后的路径」，客户端算最稳：服务端拿不到
  // 与浏览器一致的当前路径。没有语言段时（账户页等）后缀为空。
  const prefixLanguage = localeFromPathname(pathname || '');
  const pathSuffix = prefixLanguage ? (pathname || '').slice(prefixLanguage.length + 1) : '';
  const isDocsPage = pathname?.startsWith('/docs');
  // 嵌入形态页面(被 zone/子应用 iframe 弹层加载),不渲染整站页头页脚
  const isEmbedPage = pathname?.startsWith('/auth/login-embed');

  if (isEmbedPage) {
    return <main>{children}</main>;
  }

  return (
    <>
      <HtmlLang />
      <Header site={site} language={language} pathSuffix={pathSuffix} />
      <main className="flex-1">
        {children}
      </main>
      {!isDocsPage && <Footer site={site} language={language} />}
    </>
  );
}

