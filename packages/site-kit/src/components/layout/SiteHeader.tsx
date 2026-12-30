'use client';

import { useRef, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@mosaic-base/auth-ui';
import type { PublicSiteCopy, ResolvedSiteConfig } from '@mosaic-base/site-contract';
import { redirectSiteAuth, siteSignInPath } from '../../lib/auth-return-path';
import type { NavItem } from '../../lib/nav';
import { useSiteRuntime } from '../../platform/browser';
import { AppLink } from '../AppLink';
import { SiteAuthDialog } from './SiteAuthDialog';
import { SiteHeaderView, SiteSignIn } from './SiteHeaderView';

export default function SiteHeader({ site, homeHref, nav, language, copy, languageControl, canSignIn }: {
  homeHref?: string | null;
  site: ResolvedSiteConfig | null; nav: readonly NavItem[]; language: string;
  languageControl?: ReactNode; canSignIn: boolean;
  copy: PublicSiteCopy;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { client, state } = useAuth();
  const { enableAuth, restoreSiteSession } = useSiteRuntime();
  const [signingIn, setSigningIn] = useState(false);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const user = state.status === 'authenticated' ? state.user : null;
  const isAuthPage = pathname === '/auth' || pathname?.startsWith('/auth/');

  const profileHref = homeHref === null ? undefined
    : homeHref && /^https?:\/\//i.test(homeHref) ? new URL('/profile', homeHref).href : '/profile';

  return <SiteHeaderView {...{ site, homeHref, nav, language, copy, pathname, languageControl, user }}
    Link={AppLink} profileHref={profileHref} accountTriggerRef={accountTrigger}
    onSignOut={client ? async () => {
      const result = await client.signOut();
      if (result.error) return false;
      router.refresh();
      return true;
    } : undefined}
    signIn={canSignIn && !isAuthPage && (restoreSiteSession
      ? client && <SiteSignIn copy={copy} onClick={() => {
        client.signInAtSite(location.pathname + location.search + location.hash);
      }} />
      : (
      <SiteAuthDialog open={signingIn} onOpenChange={open => {
        setSigningIn(open);
        if (open) enableAuth();
      }} copy={copy} identifierFirst trigger={<SiteSignIn copy={copy} />} restoreFocus={() => accountTrigger.current}
        onSuccess={() => router.refresh()} onRedirect={(url, realm) => redirectSiteAuth(url, realm)}
        footer={<a href={siteSignInPath(pathname || '/')} onClick={event => {
          event.currentTarget.href = siteSignInPath(location.pathname + location.search + location.hash);
        }}>{copy['site.fullSignIn']}</a>} />
    ))} />;
}
