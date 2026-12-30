'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, useTransition } from 'react';
import { useLocale, useSiteRuntime } from '../../platform/browser';
import type { PublicSiteCopy, ResolvedSiteConfig, SiteMenuLink } from '@mosaic-base/site-contract';
import type { LocaleSnapshot } from '@mosaic-base/shell';
import { writingDirection } from '../../lib/locale';
import type { NavItem } from '../../lib/nav';
import { SiteLanguage, SiteAppearance } from './SitePreferences';
import SiteHeader from './SiteHeader';
import SiteFooter from './SiteFooter';
import { SiteText } from './SiteText';

const SiteCopyContext = createContext<PublicSiteCopy | undefined>(undefined);

export function useSiteCopy() {
  return useContext(SiteCopyContext);
}

export default function SiteLayout({
  children,
  site,
  homeHref,
  nav = [],
  menu,
  preference,
  language,
  copy,
  canSetLocale,
  canSignIn,
  refreshContent,
}: {
  children: React.ReactNode;
  /** 页头页脚用的站点配置；读不到时为 null，两者各自降级。 */
  site: ResolvedSiteConfig | null;
  homeHref?: string | null;
  /** 注册数据驱动的全局导航(服务端取好传入,随业务启停联动)。 */
  nav?: readonly NavItem[];
  menu?: readonly SiteMenuLink[] | null;
  preference: LocaleSnapshot;
  language: string;
  copy: PublicSiteCopy;
  canSetLocale: boolean;
  canSignIn: boolean;
  /** Some applications keep the current page visible until a new localized view is ready. */
  refreshContent?: (locale: string) => Promise<void>;
}) {
  const { getSdk } = useSiteRuntime();
  const locale = useLocale();
  const router = useRouter();
  const lastRequested = useRef(preference.locale);
  const saving = useRef(false);
  const [savingPreference, setSavingPreference] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [failed, setFailed] = useState<string>();
  useEffect(() => {
    if (refreshContent || !canSetLocale || lastRequested.current === locale) return;
    lastRequested.current = locale;
    startRefresh(() => router.refresh());
  }, [refreshContent, canSetLocale, locale, router]);
  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = writingDirection(language);
  }, [language]);
  async function selectLocale(next: string) {
    if (saving.current) return;
    saving.current = true;
    setFailed(undefined);
    setSavingPreference(true);
    try {
      if (next !== locale) await (await getSdk('platform.locale')).setLocale(next);
      if (refreshContent) await refreshContent(next);
      else if (next === locale && next !== preference.locale) startRefresh(() => router.refresh());
    } catch {
      setFailed(next);
    } finally {
      setSavingPreference(false);
      saving.current = false;
    }
  }
  const displayedLocale = refreshContent ? preference.locale : locale;
  return (
    <>
      <a className="site-skip-link" href="#site-main"><SiteText copy={copy} label="nav.skipMain" /></a>
      <SiteHeader homeHref={homeHref} site={site} language={language} nav={menu ?? nav} copy={copy} languageControl={<>{canSetLocale && <SiteLanguage locale={displayedLocale} locales={preference.supportedLocales}
          disabled={savingPreference || refreshing} onSelect={selectLocale} copy={copy} />}<SiteAppearance copy={copy} /></>}
        canSignIn={canSignIn} />
      {failed && <p role="alert" className="site-container pt-3 text-sm text-muted-foreground">
        {copy['site.switchError']}{' '}
        <button type="button" className="underline" onClick={() => void selectLocale(failed)}>
          {copy['site.retry']}
        </button>
      </p>}
      <main id="site-main" tabIndex={-1} className="flex-1">
        <SiteCopyContext.Provider value={copy}>{children}</SiteCopyContext.Provider>
      </main>
      <SiteFooter homeHref={homeHref} site={site} nav={nav} copy={copy} />
    </>
  );
}
