'use client';

import { usePathname } from 'next/navigation';
import type { ResolvedSiteConfig } from '@optimus/site-contract';
import Header from '../components/layout/Header';
import Footer from '../components/layout/Footer';

export default function LayoutClient({
  children,
  site,
}: {
  children: React.ReactNode;
  /** 页头页脚用的站点配置；读不到时为 null，两者各自降级。 */
  site: ResolvedSiteConfig | null;
}) {
  const pathname = usePathname();
  const isDocsPage = pathname?.startsWith('/docs');
  // 嵌入形态页面(被 zone/子应用 iframe 弹层加载),不渲染整站页头页脚
  const isEmbedPage = pathname?.startsWith('/auth/login-embed');

  if (isEmbedPage) {
    return <main>{children}</main>;
  }

  return (
    <>
      <Header site={site} />
      <main className="flex-1">
        {children}
      </main>
      {!isDocsPage && <Footer site={site} />}
    </>
  );
}

