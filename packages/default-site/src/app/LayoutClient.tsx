'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { useLocale, useSiteRuntime } from '@mosaic-base/site-kit/browser';
import type { ResolvedSiteConfig } from '@mosaic-base/site-contract';
import type { LocaleSnapshot } from '@mosaic-base/shell';
import { AppLink } from '@mosaic-base/site-kit/ui';
import { DropdownMenu } from 'radix-ui';
import { Check, ChevronDown, Languages } from 'lucide-react';
import { nativeLanguageName, uiText, type NavItem } from '@mosaic-base/site-kit';
import { Button, menuContentClass, menuItemClass } from '../components/site-controls';
import SiteHeader from '../components/site-header';

export default function LayoutClient({
  children,
  site,
  nav = [],
  preference,
  language,
  canSetLocale,
  canSignIn,
}: {
  children: React.ReactNode;
  /** 页头页脚用的站点配置；读不到时为 null，两者各自降级。 */
  site: ResolvedSiteConfig | null;
  /** 注册数据驱动的全局导航(服务端取好传入,随业务启停联动)。 */
  nav?: NavItem[];
  preference: LocaleSnapshot;
  language: string;
  canSetLocale: boolean;
  canSignIn: boolean;
}) {
  const { getSdk } = useSiteRuntime();
  const locale = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const lastRequested = useRef(preference.locale);
  const saving = useRef(false);
  const [savingPreference, setSavingPreference] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!canSetLocale || lastRequested.current === locale) return;
    lastRequested.current = locale;
    startRefresh(() => router.refresh());
  }, [canSetLocale, locale, router]);
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  async function selectLocale(next: string) {
    if (saving.current) return;
    saving.current = true;
    setFailed(false);
    setSavingPreference(true);
    try {
      await (await getSdk('platform.locale')).setLocale(next);
      if (next === locale && next !== preference.locale) startRefresh(() => router.refresh());
    } catch {
      setFailed(true);
    } finally {
      setSavingPreference(false);
      saving.current = false;
    }
  }
  const languageControl = canSetLocale && preference.supportedLocales.length > 0 ? (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <Button type="button" variant="ghost" data-testid="site-language-trigger"
          className="gap-1.5 px-2 sm:px-3" aria-label={`${uiText(locale).language}: ${nativeLanguageName(locale)}`}
          disabled={savingPreference || refreshing}>
          <Languages />
          <span className="hidden sm:inline">{nativeLanguageName(locale)}</span>
          <ChevronDown className="hidden text-muted-foreground sm:block" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={8} className={menuContentClass}>
          <DropdownMenu.Label className="px-2.5 py-1.5 text-xs font-medium text-muted-foreground">{uiText(locale).language}</DropdownMenu.Label>
          <DropdownMenu.RadioGroup value={locale}>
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
  // 嵌入形态页面(被 zone/子应用 iframe 弹层加载),不渲染整站页头页脚
  const isEmbedPage = pathname?.startsWith('/auth/login-embed');

  if (isEmbedPage) {
    return <main>{children}</main>;
  }

  return (
    <>
      <SiteHeader site={site} language={language} nav={nav} languageControl={languageControl} canSignIn={canSignIn} />
      {failed && <p role="alert" className="mx-auto max-w-6xl px-4 pt-3 text-sm text-muted-foreground sm:px-6">
        {language === 'zh-CN' ? '保存语言失败，请重试。' : 'Language could not be saved. Try again.'}
      </p>}
      <main className="flex-1">
        {children}
      </main>
      {site && <footer className="border-t border-border bg-background">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-6 text-sm text-muted-foreground sm:px-6">
          <AppLink href="/" lang={site.language} dir="auto" className="rounded-sm font-medium text-foreground">{site.name}</AppLink>
          <span lang={site.language} dir="auto">© {new Date().getFullYear()} {site.name}</span>
        </div>
      </footer>}
    </>
  );
}

