'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { SiteLayout } from '@mosaic-base/site-kit/ui';
import type { ContentChrome, ContentView } from '../../lib/blog';

type ContentUpdate = { address: string; view: ContentView | null; chrome: ContentChrome };
type ContentContext = { chrome: ContentChrome; update: ContentUpdate | null };
const ContentUpdateContext = createContext<ContentContext | null>(null);
const responseType = 'application/vnd.mosaic.content-blog+json';

export function ContentLayout({ children, chrome, canSetLocale, canSignIn }: {
  children: ReactNode; chrome: ContentChrome; canSetLocale: boolean; canSignIn: boolean;
}) {
  const [update, setUpdate] = useState<ContentUpdate | null>(null);
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const address = typeof window === 'undefined'
    ? pageAddress(pathname, query)
    : pageAddress(window.location.pathname, new URLSearchParams(window.location.search).toString());

  async function refreshContent(locale: string) {
    const url = new URL(window.location.href);
    const response = await fetch(url, { cache: 'no-store', headers: { Accept: responseType } });
    if ((!response.ok && response.status !== 404) || !response.headers.get('content-type')?.startsWith(responseType)) {
      throw new Error('Content unavailable');
    }
    const { chrome: nextChrome, ...content }: ContentView & { chrome: ContentChrome } = await response.json();
    if (nextChrome.preference.locale !== locale || (response.ok && (!content.data || content.data.kind === 'redirect'))) {
      throw new Error('Unexpected content response');
    }
    if (window.location.href !== url.href) return;
    const title = response.ok
      ? (content.data.kind === 'detail' ? content.data.article.seoTitle || content.title : content.title)
      : nextChrome.copy['content.notFound'];
    document.title = nextChrome.site ? `${title} | ${nextChrome.site.name}` : title;
    setUpdate({ address: pageAddress(url.pathname, url.searchParams.toString()), view: response.ok ? content : null, chrome: nextChrome });
  }

  const renderedChrome = update?.chrome ?? chrome;
  return <SiteLayout {...renderedChrome} canSetLocale={canSetLocale} canSignIn={canSignIn} refreshContent={refreshContent}>
    <ContentUpdateContext.Provider value={{ chrome: renderedChrome, update: update?.address === address ? update : null }}>
      {children}
    </ContentUpdateContext.Provider>
  </SiteLayout>;
}

function pageAddress(path: string, query: string) {
  return query ? `${path}?${query}` : path;
}

export function useContentView(initial: ContentView) {
  const context = useContext(ContentUpdateContext);
  return {
    view: context?.update ? context.update.view : initial,
    copy: context?.chrome.copy ?? initial.copy,
    nav: context?.chrome.nav ?? [],
    homeHref: context?.chrome.homeHref ?? null,
  };
}
