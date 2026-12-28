'use client';

import { useEffect, useState } from 'react';
import { createBrowserAuthClient } from '@mosaic-base/auth-sdk';
import { useAuth } from '@mosaic-base/auth-ui';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { clearSiteAuthReturn, readSiteAuthReturn, siteSignInPath } from '@mosaic-base/site-kit';
import { AppLink, SiteButton, SiteText } from '@mosaic-base/site-kit/ui';

type Failure = 'cancelled' | 'denied' | 'unavailable';
type Status = Failure | 'checking' | 'expired' | 'success';

export function CallbackResult({ copy, failure, linkRequired }: { copy: PublicSiteCopy; failure?: Failure; linkRequired: boolean }) {
  const { client, state } = useAuth();
  const [status, setStatus] = useState<Status>(failure ?? 'checking');
  const [intent, setIntent] = useState<ReturnType<typeof readSiteAuthReturn> | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const next = readSiteAuthReturn();
    setIntent(next);
    if (linkRequired && !failure) window.location.replace(siteSignInPath(next.path, next.realm, next.application) + '&auth_link=required');
  }, [linkRequired, failure]);

  const realm = intent?.realm;
  const returnTo = intent?.path ?? '/';
  useEffect(() => {
    if (!intent || failure || linkRequired || (!realm && !client)) return;
    let active = true;
    const scoped = realm ? createBrowserAuthClient({ realmKey: realm, apiBaseUrl: new URL('/api', location.origin).href }) : null;
    const verifier = scoped ?? client;
    if (!verifier) return;
    setStatus('checking');
    void verifier.getUser().then(result => {
      if (!active) return;
      if (result.error) {
        setStatus(result.error.status === 403 ? 'denied' : 'unavailable');
        return;
      }
      if (!result.data.user) { setStatus('expired'); return; }
      setStatus('success');
      clearSiteAuthReturn();
      window.location.replace(returnTo);
    }).catch(() => { if (active) setStatus('unavailable'); });
    return () => { active = false; scoped?.dispose(); };
  }, [attempt, client, failure, intent, linkRequired, realm, returnTo]);

  const cannotVerify = !realm && !client;
  const displayed = cannotVerify && !failure && state.status === 'unavailable' ? 'unavailable' : status;
  const signIn = siteSignInPath(returnTo, realm, intent?.application);
  return <div className="site-container py-12 sm:py-20">
    <section className="site-account-panel" aria-labelledby="callback-title">
      <h1 id="callback-title" className="site-title text-[2rem]" role={displayed === 'checking' ? 'status' : undefined} aria-live="polite">
        <SiteText copy={copy} label={`auth.callback.${displayed}`} />
      </h1>
      {displayed !== 'checking' && <div className="mt-5 flex flex-wrap gap-2">
        {displayed === 'unavailable' && (failure || cannotVerify
          ? <SiteButton asChild><a href={signIn}>{copy['site.retry']}</a></SiteButton>
          : <SiteButton type="button" onClick={() => setAttempt(value => value + 1)}>{copy['site.retry']}</SiteButton>)}
        {(displayed === 'cancelled' || displayed === 'expired') && <SiteButton asChild><AppLink href={signIn}>{copy['site.signIn']}</AppLink></SiteButton>}
        <SiteButton asChild variant="outline"><AppLink href={returnTo}>{copy[displayed === 'success' ? 'auth.callback.continue' : 'auth.back']}</AppLink></SiteButton>
      </div>}
    </section>
  </div>;
}
