'use client';

import { forwardRef, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { Avatar, DropdownMenu } from 'radix-ui';
import { ChevronDown, LogIn, LogOut, UserRound } from 'lucide-react';
import { BRAND_NAME } from '@mosaic-base/brand';
import type { PublicSiteCopy, ResolvedSiteConfig } from '@mosaic-base/site-contract';
import type { NavItem } from '../../lib/nav';
import { Logo } from '../Logo';
import { SiteButton as Button, menuContentClass, menuItemClass } from './SiteButton';
import { SiteNavigation } from './SiteNavigation';
import type { SiteLink } from './SiteLink';

export const SiteSignIn = forwardRef<HTMLButtonElement, ComponentProps<typeof Button> & { copy: PublicSiteCopy; href?: string }>(
  function SiteSignIn({ copy, href, ...props }, ref) {
    const content = <><LogIn className="sm:hidden" aria-hidden />
      <span className="hidden max-w-36 truncate sm:inline">{copy['site.signIn']}</span></>;
    const appearance = { variant: 'ghost' as const, className: 'site-account-entry rounded-full',
      'aria-label': copy['site.signIn'], lang: copy.fallbackLocales?.['site.signIn'] };
    return href
      ? <Button {...appearance} asChild><a href={href}>{content}</a></Button>
      : <Button {...appearance} {...props} type="button" ref={ref}>{content}</Button>;
  },
);

export function SiteHeaderView({ site, homeHref = "/", nav, language, copy, pathname, Link, languageControl, actions,
  user, profileHref, onSignOut, signIn, accountTriggerRef }: {
  homeHref?: string | null;
  site: ResolvedSiteConfig | null;
  nav: readonly NavItem[];
  language: string;
  copy: PublicSiteCopy;
  pathname: string | null;
  Link: SiteLink;
  languageControl?: ReactNode;
  actions?: ReactNode;
  user?: { nickname?: string | null; username?: string | null; email?: string | null; phone?: string | null; avatar?: string | null } | null;
  profileHref?: string;
  onSignOut?: () => Promise<boolean>;
  signIn?: ReactNode;
  accountTriggerRef?: Ref<HTMLButtonElement>;
}) {
  const brand = site?.name || BRAND_NAME;
  const [signingOut, setSigningOut] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);
  const accountName = user?.nickname || user?.username || user?.email?.split('@')[0] || user?.phone || copy['site.profile'];
  async function signOut() {
    if (!onSignOut || signingOut) return;
    setLogoutFailed(false);
    setSigningOut(true);
    try {
      if (!await onSignOut()) setLogoutFailed(true);
    } catch {
      setLogoutFailed(true);
    } finally {
      setSigningOut(false);
    }
  }

  const brandContent = <>
    {site?.logoUrl
      ? /* eslint-disable-next-line @next/next/no-img-element -- Configured site logo has no fixed host. */
        <img src={site.logoUrl} alt="" width={28} height={28} className="size-7 shrink-0 object-contain" />
      : <span className="flex shrink-0"><Logo size={28} /></span>}
    <span lang={site?.language} dir="auto" className="truncate text-base font-semibold tracking-tight">{brand}</span>
  </>;

  return <header className="site-header">
    <div className="site-container site-header-inner">
      {homeHref
        ? <Link href={homeHref} className="site-brand" data-site-brand>{brandContent}</Link>
        : <span className="site-brand">{brandContent}</span>}
      <SiteNavigation nav={nav} pathname={pathname} copy={copy} Link={Link} />
      <div className="site-header-actions">
        {actions}
        {languageControl}
        {user ? <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button ref={accountTriggerRef} type="button" variant="ghost" aria-label={accountName} className="gap-1.5 rounded-full px-1.5 sm:max-w-48 sm:px-2.5">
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
              {profileHref && <DropdownMenu.Item asChild className={menuItemClass}><Link href={profileHref}><UserRound />{copy['site.profile']}</Link></DropdownMenu.Item>}
              {profileHref && <DropdownMenu.Separator className="my-1 h-px bg-border" />}
              <DropdownMenu.Item className={menuItemClass} disabled={!onSignOut || signingOut} onSelect={() => void signOut()}><LogOut />{copy['site.signOut']}</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root> : signIn}
      </div>
    </div>
    {logoutFailed && <p role="alert" className="site-container pb-2 text-sm text-muted-foreground">
      {copy['site.signOutError']}
    </p>}
  </header>;
}
