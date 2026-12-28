'use client';

import { useEffect, useState } from 'react';
import { createBrowserAuthClient, type AuthClient } from '@mosaic-base/auth-sdk';
import { AuthProvider } from '@mosaic-base/auth-ui';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { clearSiteAuthReturn, redirectSiteAuth, saveSiteAuthReturn } from '@mosaic-base/site-kit';
import { AppLink, SiteAuthPanel } from '@mosaic-base/site-kit/ui';

export function StandaloneLogin({ copy, returnTo, mode, realmKey, applicationKey, locale, linkRequired, requireFreshSignIn }: {
  copy: PublicSiteCopy; returnTo: string; mode: 'login' | 'register'; realmKey?: string; applicationKey?: string; locale?: string; linkRequired?: boolean; requireFreshSignIn?: boolean;
}) {
  const [client, setClient] = useState<AuthClient | null>(null);
  useEffect(() => {
    if (!realmKey) return;
    const scoped = createBrowserAuthClient({ realmKey, applicationKey, apiBaseUrl: new URL('/api', location.origin).href });
    setClient(scoped);
    return () => scoped.dispose();
  }, [realmKey, applicationKey]);
  const panel = <SiteAuthPanel copy={copy} titleLevel={1} initialMode={mode}
    identifierFirst={!realmKey && !linkRequired && mode === 'login'}
    requireFreshSignIn={requireFreshSignIn}
    slots={requireFreshSignIn ? { beforeForm: <p role="status">{copy['auth.siteReauthenticate']}</p> } : undefined}
    footer={<AppLink href={requireFreshSignIn ? '/' : returnTo}>{copy['auth.back']}</AppLink>}
    onSuccess={() => { clearSiteAuthReturn(); window.location.assign(returnTo); }}
    onRedirect={(url, realm) => redirectSiteAuth(url, realm, returnTo, realm === realmKey ? applicationKey : undefined)} />;
  return realmKey ? <AuthProvider client={client} realmKey={realmKey} locale={locale}>{panel}</AuthProvider> : panel;
}

export function EmbeddedLogin({ copy }: { copy: PublicSiteCopy }) {
  function redirect(url: string, realm?: string) {
    let returnTo = '/';
    try {
      if (window.parent !== window) {
        const { pathname, search, hash } = window.parent.location;
        returnTo = pathname + search + hash;
      }
    } catch {
      // An embedded host on a different origin cannot share its current URL.
    }
    saveSiteAuthReturn(returnTo, realm);
    window.top?.location.assign(url);
  }

  return <SiteAuthPanel copy={copy} embedded titleLevel={1} onRedirect={redirect} onSuccess={() => {
    if (window.parent !== window) window.parent.postMessage({ type: 'mosaic:login-success' }, window.location.origin);
    else window.location.assign('/');
  }} />;
}
