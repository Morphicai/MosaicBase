'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, useTransition } from 'react';
import { useLocale, useSiteRuntime } from '../../platform/browser';
import type { PublicSiteCopy, ResolvedSiteConfig, SiteMenuLink } from '@mosaic-base/site-contract';
import type { LocaleSnapshot } from '@mosaic-base/shell';
import { DropdownMenu } from 'radix-ui';
import { Check, ChevronDown, Languages, Monitor, Moon, Sun } from 'lucide-react';
import { nativeLanguageName, writingDirection } from '../../lib/locale';
import { useTheme, type Theme } from '../../design-system';
import type { NavItem } from '../../lib/nav';
import { SiteButton as Button, menuContentClass, menuItemClass } from './SiteButton';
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
  const languageControl = canSetLocale && preference.supportedLocales.length > 1 ? (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button type="button" variant="ghost" data-testid="site-language-trigger"
          className="h-9 gap-1.5 rounded-full px-2 sm:px-3" aria-label={`${copy['site.language']}: ${nativeLanguageName(displayedLocale)}`}
          disabled={savingPreference || refreshing}>
          <Languages />
          <span className="hidden sm:inline">{nativeLanguageName(displayedLocale)}</span>
          <ChevronDown className="hidden text-muted-foreground sm:block" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className={menuContentClass}>
          <DropdownMenu.Label className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">{copy['site.language']}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={displayedLocale}>
            {preference.supportedLocales.map(option => (
              <DropdownMenu.RadioItem key={option} lang={option} value={option} className={menuItemClass} onSelect={() => void selectLocale(option)}>
                <span className="w-4 shrink-0"><DropdownMenu.ItemIndicator><Check /></DropdownMenu.ItemIndicator></span>
                {nativeLanguageName(option)}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  ) : undefined;
  return (
    <>
      <a className="site-skip-link" href="#site-main"><SiteText copy={copy} label="nav.skipMain" /></a>
      <SiteHeader site={site} language={language} nav={menu ?? nav} copy={copy} languageControl={<>{languageControl}<SiteAppearance copy={copy} /></>}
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
      <SiteFooter site={site} nav={nav} copy={copy} />
    </>
  );
}

const themeChoices = [
  { value: 'auto', label: 'site.themeSystem', Icon: Monitor },
  { value: 'light', label: 'site.themeLight', Icon: Sun },
  { value: 'dark', label: 'site.themeDark', Icon: Moon },
] as const;

function SiteAppearance({ copy }: { copy: PublicSiteCopy }) {
  const { theme, setTheme } = useTheme();
  const { Icon } = themeChoices.find(option => option.value === theme) ?? themeChoices[0];
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <Button type="button" variant="ghost" className="size-9 rounded-full px-0" aria-label={copy['site.appearance']}><Icon aria-hidden="true" /></Button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content align="end" sideOffset={8} className={menuContentClass}>
        <DropdownMenu.RadioGroup value={theme} onValueChange={value => setTheme(value as Theme)}>
          {themeChoices.map(({ value, label, Icon: OptionIcon }) => <DropdownMenu.RadioItem key={value} value={value} className={menuItemClass}>
            <OptionIcon aria-hidden="true" />
            <SiteText copy={copy} label={label} />
            <DropdownMenu.ItemIndicator className="ms-auto"><Check aria-hidden="true" /></DropdownMenu.ItemIndicator>
          </DropdownMenu.RadioItem>)}
        </DropdownMenu.RadioGroup>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}
