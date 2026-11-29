'use client';

import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { safeReturnPath } from '@mosaic-base/site-kit';
import { SiteAuthPanel } from '@mosaic-base/site-kit/ui';

export function StandaloneLogin({ copy, returnTo, mode }: { copy: PublicSiteCopy; returnTo: string; mode: 'login' | 'register' }) {
  return <SiteAuthPanel copy={copy} title={copy[mode === 'register' ? 'auth.register' : 'site.signInTitle']}
    titleLevel={1} initialMode={mode} identifierFirst={mode === 'login'}
    onSuccess={() => { window.location.assign(returnTo); }}
    onRedirect={url => {
      window.sessionStorage.setItem('mosaic:auth:return-to', returnTo);
      window.location.assign(url);
    }} />;
}

export function EmbeddedLogin({ copy }: { copy: PublicSiteCopy }) {
  function redirect(url: string) {
    let returnTo = '/';
    try {
      if (window.parent !== window) {
        const { pathname, search, hash } = window.parent.location;
        returnTo = safeReturnPath(pathname + search + hash);
      }
    } catch {
      // An embedded host on a different origin cannot share its current URL.
    }
    window.sessionStorage.setItem('mosaic:auth:return-to', returnTo);
    window.top?.location.assign(url);
  }

  return <SiteAuthPanel copy={copy} titleLevel={1} onRedirect={redirect} onSuccess={() => {
    if (window.parent !== window) window.parent.postMessage({ type: 'mosaic:login-success' }, window.location.origin);
    else window.location.assign('/');
  }} />;
}
