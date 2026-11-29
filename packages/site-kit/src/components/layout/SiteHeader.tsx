'use client';

import { useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Avatar, Dialog, DropdownMenu } from 'radix-ui';
import { ChevronDown, LogIn, LogOut, UserRound, X } from 'lucide-react';
import { useAuth } from '@mosaic-base/auth-ui';
import { BRAND_NAME } from '@mosaic-base/brand';
import type { PublicSiteCopy, ResolvedSiteConfig } from '@mosaic-base/site-contract';
import { safeReturnPath } from '../../lib/auth-return-path';
import type { NavItem } from '../../lib/nav';
import { useSiteRuntime } from '../../platform/browser';
import { AppLink } from '../AppLink';
import { Logo } from '../Logo';
import { SiteButton as Button, menuContentClass, menuItemClass } from './SiteButton';
import { SiteAuthPanel } from './SiteAuthPanel';
import { SiteNavigation } from './SiteNavigation';

export default function SiteHeader({ site, nav, language, copy, languageControl, canSignIn }: {
  site: ResolvedSiteConfig | null; nav: readonly NavItem[]; language: string;
  languageControl?: ReactNode; canSignIn: boolean;
  copy: PublicSiteCopy;
}) {
  const brand = site?.name || BRAND_NAME;
  const pathname = usePathname();
  const router = useRouter();
  const { client, state } = useAuth();
  const { enableAuth } = useSiteRuntime();
  const [signingIn, setSigningIn] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const user = state.status === 'authenticated' ? state.user : null;
  const accountName = user?.nickname || user?.username || user?.email?.split('@')[0] || user?.phone || copy['site.profile'];
  const isAuthPage = pathname === '/auth' || pathname?.startsWith('/auth/');
  function returnPath() {
    return safeReturnPath(window.location.pathname + window.location.search + window.location.hash);
  }
  async function signOut() {
    if (!client || signingOut) return;
    setLogoutFailed(false);
    setSigningOut(true);
    try {
      const result = await client.signOut();
      if (result.error) setLogoutFailed(true);
      else router.refresh();
    } catch {
      setLogoutFailed(true);
    } finally {
      setSigningOut(false);
    }
  }

  return <header className="site-header">
    <div className="site-container site-header-inner">
      <AppLink href="/" className="site-brand" data-site-brand>
        {site?.logoUrl
          ? /* eslint-disable-next-line @next/next/no-img-element -- Configured site logo has no fixed host. */
            <img src={site.logoUrl} alt="" width={28} height={28} className="size-7 shrink-0 object-contain" />
          : <span className="flex shrink-0"><Logo size={28} /></span>}
        <span lang={site?.language} dir="auto" className="truncate text-base font-semibold tracking-tight">{brand}</span>
      </AppLink>
      <SiteNavigation nav={nav} pathname={pathname} copy={copy} />
      <div className="site-header-actions">
        {languageControl}
        {user ? <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button ref={accountTrigger} type="button" variant="ghost" aria-label={accountName} className="gap-1.5 rounded-full px-1.5 sm:max-w-48 sm:px-2.5">
              <Avatar.Root className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-xs font-semibold text-foreground">
                {user.avatar && <Avatar.Image src={user.avatar} alt="" className="size-full object-cover" />}
                <Avatar.Fallback>{accountName.charAt(0).toLocaleUpperCase(language)}</Avatar.Fallback>
              </Avatar.Root>
              <span className="hidden truncate sm:block">{accountName}</span>
              <ChevronDown aria-hidden="true" className="hidden text-muted-foreground sm:block" />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={8} className={menuContentClass}>
              <DropdownMenu.Label className="max-w-60 truncate px-2.5 py-1.5 text-xs font-medium text-muted-foreground">{accountName}</DropdownMenu.Label>
              <DropdownMenu.Item asChild className={menuItemClass}><AppLink href="/profile"><UserRound />{copy['site.profile']}</AppLink></DropdownMenu.Item>
              <DropdownMenu.Separator className="my-1 h-px bg-border" />
              <DropdownMenu.Item className={menuItemClass} disabled={!client || signingOut} onSelect={() => void signOut()}><LogOut />{copy['site.signOut']}</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root> : canSignIn && !isAuthPage && <Dialog.Root open={signingIn} onOpenChange={open => {
          setSigningIn(open);
          if (open) enableAuth();
        }}>
          <Dialog.Trigger asChild>
            <Button type="button" variant="ghost" className="site-account-entry rounded-full" aria-label={copy['site.signIn']} lang={copy.fallbackLocales?.['site.signIn']}>
              <LogIn className="sm:hidden" aria-hidden /><span className="hidden max-w-36 truncate sm:inline">{copy['site.signIn']}</span>
            </Button>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[65] bg-black/50" />
            <Dialog.Content onCloseAutoFocus={event => {
              if (accountTrigger.current) { event.preventDefault(); accountTrigger.current.focus(); }
            }} className="fixed left-1/2 top-1/2 z-[70] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl border border-border bg-card px-6 pt-12 pb-6 text-card-foreground shadow-xl sm:px-8">
              <Dialog.Title className="sr-only">{copy['site.signInTitle']}</Dialog.Title>
              <Dialog.Description className="sr-only">{copy['site.signInDescription']}</Dialog.Description>
              <Dialog.Close asChild>
                <Button type="button" variant="ghost" className="absolute end-3 top-3 size-9 px-0" aria-label={copy['site.closeSignIn']}><X /></Button>
              </Dialog.Close>
              <SiteAuthPanel copy={copy}
                onSuccess={() => { setSigningIn(false); router.refresh(); }}
                onRedirect={url => {
                  window.sessionStorage.setItem('mosaic:auth:return-to', returnPath());
                  window.location.assign(url);
                }}
              />
              <a href={'/auth?redirect=' + encodeURIComponent(pathname || '/')} onClick={event => {
                event.currentTarget.href = '/auth?redirect=' + encodeURIComponent(returnPath());
              }} className="mt-4 inline-block text-xs text-muted-foreground underline-offset-4 hover:underline">
                {copy['site.fullSignIn']}
              </a>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>}
      </div>
    </div>
    {logoutFailed && <p role="alert" className="site-container pb-2 text-sm text-muted-foreground">
      {copy['site.signOutError']}
    </p>}
  </header>;
}
