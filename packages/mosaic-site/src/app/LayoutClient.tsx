'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSiteRuntime } from '@mosaic-base/site-kit/browser';
import type { ResolvedSiteConfig } from '@mosaic-base/site-contract';
import { Header, Footer } from '@mosaic-base/site-kit/ui';
import { pageLanguage, pickServedLanguage } from '@mosaic-base/site-kit';
import type { NavItem } from '@mosaic-base/site-kit';


export default function LayoutClient({
  children,
  site,
  nav,
}: {
  children: React.ReactNode;
  /** 页头页脚用的站点配置；读不到时为 null，两者各自降级。 */
  site: ResolvedSiteConfig | null;
  /** 注册数据驱动的全局导航(服务端取好传入,随业务启停联动)。 */
  nav?: NavItem[];
}) {
  const { getSdk, epoch } = useSiteRuntime();
  const pathname = usePathname();
  const requestedLanguage = pageLanguage(pathname ?? '', useSearchParams());
  const [chromeSite, setChromeSite] = useState(site);
  // The root layout survives soft navigation. Its initial site cannot determine
  // the language or brand of the next route; read the current public SDK value.
  useEffect(() => {
    let active = true;
    const read = getSdk('site.config').then(sites => sites.getConfig(requestedLanguage ?? undefined).catch((error: { status?: number }) => {
      // An unsupported locale renders a 404, whose chrome still uses the default site.
      if (requestedLanguage && error.status === 400) return sites.getConfig();
      throw error;
    }));
    read.then((nextSite) => {
      if (active) setChromeSite(nextSite);
    }).catch((error: Error) => {
      if (!active) return;
      console.error('[site-chrome] Public site read failed:', error.message);
      // Keep the server-rendered public chrome while the optional client capability recovers.
    });
    // A slower response for the previous language must not overwrite a newer choice.
    return () => { active = false; };
  }, [requestedLanguage, site, getSdk, epoch]);
  // A missing site translation may fall back to another language's name. UI copy
  // and content links still follow the enabled language in the URL.
  const isDocsPage = pathname === '/docs' || pathname?.startsWith('/docs/');
  const language = (isDocsPage ? requestedLanguage : pickServedLanguage(requestedLanguage, chromeSite?.enabledLanguages, chromeSite?.language))
    ?? requestedLanguage ?? undefined;
  // 嵌入形态页面(被 zone/子应用 iframe 弹层加载),不渲染整站页头页脚
  const isEmbedPage = pathname?.startsWith('/auth/login-embed');

  if (isEmbedPage) {
    return <main>{children}</main>;
  }

  return (
    <>
      <Header site={chromeSite} language={language} nav={nav} />
      <main className="flex-1">
        {children}
      </main>
      {!isDocsPage && <Footer site={chromeSite} language={language} />}
    </>
  );
}

