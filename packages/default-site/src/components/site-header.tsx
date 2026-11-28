'use client';

import { useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Avatar, Dialog, DropdownMenu } from 'radix-ui';
import { ChevronDown, LogIn, LogOut, Menu, UserRound, X } from 'lucide-react';
import { AuthPanel, useAuth } from '@mosaic-base/auth-ui';
import { BRAND_NAME } from '@mosaic-base/brand';
import type { ResolvedSiteConfig } from '@mosaic-base/site-contract';
import { safeReturnPath, uiText, type NavItem } from '@mosaic-base/site-kit';
import { useSiteRuntime } from '@mosaic-base/site-kit/browser';
import { AppLink, Logo } from '@mosaic-base/site-kit/ui';
import { Button, menuContentClass, menuItemClass } from './site-controls';

export default function SiteHeader({ site, nav, language, languageControl, canSignIn }: {
  site: ResolvedSiteConfig | null; nav: readonly NavItem[]; language: string;
  languageControl?: ReactNode; canSignIn: boolean;
}) {
  const text = uiText(language);
  const zh = language === 'zh-CN';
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
  const accountName = user?.nickname || user?.username || user?.email?.split('@')[0] || user?.phone || text.profile;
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

  return <header className="sticky top-0 z-40 border-b border-border bg-background">
    <div className="mx-auto flex min-h-16 max-w-6xl items-center gap-2 px-4 sm:gap-4 sm:px-6">
      <AppLink href="/" className="mr-auto flex min-w-0 items-center gap-2 rounded-sm">
        {site?.logoUrl
          ? /* eslint-disable-next-line @next/next/no-img-element -- Configured site logo has no fixed host. */
            <img src={site.logoUrl} alt="" width={28} height={28} className="size-7 shrink-0 object-contain" />
          : <span className="flex shrink-0"><Logo size={28} /></span>}
        <span lang={site?.language} dir="auto" className="truncate text-base font-semibold tracking-tight">{brand}</span>
      </AppLink>
      {nav.length > 0 && <>
        <nav aria-label={zh ? '站点导航' : 'Site navigation'} className="hidden min-w-0 flex-wrap items-center gap-1 md:flex">
          {nav.map(link => <AppLink key={link.href} href={link.href} className="rounded-md px-3 py-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground">{link.label}</AppLink>)}
        </nav>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button type="button" variant="ghost" className="size-10 px-0 md:hidden" aria-label={text.openMenu}><Menu /></Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={8} className={menuContentClass}>
              {nav.map(link => <DropdownMenu.Item asChild key={link.href} className={menuItemClass}><AppLink href={link.href}>{link.label}</AppLink></DropdownMenu.Item>)}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </>}
      {languageControl}
      {user ? <DropdownMenu.Root>
        <DropdownMenu.Trigger asChild>
          <Button ref={accountTrigger} type="button" variant="outline" aria-label={accountName} className="gap-1.5 px-1.5 sm:max-w-48 sm:px-2.5">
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
            <DropdownMenu.Item asChild className={menuItemClass}><AppLink href="/profile"><UserRound />{text.profile}</AppLink></DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1 h-px bg-border" />
            <DropdownMenu.Item className={menuItemClass} disabled={!client || signingOut} onSelect={() => void signOut()}><LogOut />{text.signOut}</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root> : canSignIn && !isAuthPage && <Dialog.Root open={signingIn} onOpenChange={open => {
        setSigningIn(open);
        if (open) enableAuth();
      }}>
        <Dialog.Trigger asChild>
          <Button type="button" className="gap-1.5 px-2.5 sm:px-3.5"><LogIn />{text.signIn}</Button>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[65] bg-black/50" />
          <Dialog.Content onCloseAutoFocus={event => {
            if (accountTrigger.current) { event.preventDefault(); accountTrigger.current.focus(); }
          }} className="fixed left-1/2 top-1/2 z-[70] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-xl border border-border bg-card p-5 text-card-foreground shadow-xl sm:p-6">
            <Dialog.Title className="sr-only">{text.signInTitle}</Dialog.Title>
            <Dialog.Description className="sr-only">{zh ? '登录后返回当前页面。' : 'Sign in to continue on this page.'}</Dialog.Description>
            <Dialog.Close asChild><Button type="button" variant="ghost" className="absolute right-3 top-3 size-9 px-0" aria-label={text.closeSignInDialog}><X /></Button></Dialog.Close>
            <AuthPanel
              title={text.signInTitle}
              appearance={{ variant: 'embedded', variables: {
                accentColor: 'var(--primary)', textColor: 'var(--foreground)', mutedColor: 'var(--muted-foreground)',
                backgroundColor: 'var(--card)', inputBackgroundColor: 'var(--background)', borderColor: 'var(--border)', borderRadius: '0.5rem',
              } }}
              onSuccess={() => { setSigningIn(false); router.refresh(); }}
              onRedirect={url => {
                window.sessionStorage.setItem('mosaic:auth:return-to', returnPath());
                window.location.assign(url);
              }}
            />
            <a href={'/auth?redirect=' + encodeURIComponent(pathname || '/')} onClick={event => {
              event.currentTarget.href = '/auth?redirect=' + encodeURIComponent(returnPath());
            }} className="mt-4 inline-block text-xs text-muted-foreground underline-offset-4 hover:underline">
              {zh ? '打开独立登录页' : 'Open the full sign-in page'}
            </a>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>}
    </div>
    {logoutFailed && <p role="alert" className="mx-auto max-w-6xl px-4 pb-2 text-sm text-muted-foreground">
      {zh ? '暂时无法退出，请重试。' : 'Could not sign out. Please try again.'}
    </p>}
  </header>;
}
