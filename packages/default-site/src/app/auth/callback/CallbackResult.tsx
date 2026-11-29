'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@mosaic-base/auth-ui';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { safeReturnPath } from '@mosaic-base/site-kit';
import { AppLink, SiteButton, SiteText } from '@mosaic-base/site-kit/ui';

type Failure = 'cancelled' | 'denied' | 'unavailable';
type Status = Failure | 'checking' | 'expired' | 'success';

export function CallbackResult({ copy, failure, linkRequired }: { copy: PublicSiteCopy; failure?: Failure; linkRequired: boolean }) {
  const { client, state } = useAuth();
  const [status, setStatus] = useState<Status>(failure ?? 'checking');
  const [returnTo, setReturnTo] = useState('/');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setReturnTo(safeReturnPath(window.sessionStorage.getItem('mosaic:auth:return-to')));
    if (linkRequired && !failure) window.location.replace('/auth?auth_link=required');
  }, [linkRequired, failure]);

  useEffect(() => {
    if (failure || !client || linkRequired) return;
    let active = true;
    setStatus('checking');
    void client.getUser().then(result => {
      if (!active) return;
      if (result.error) {
        setStatus(result.error.status === 403 ? 'denied' : 'unavailable');
        return;
      }
      if (!result.data.user) { setStatus('expired'); return; }
      setStatus('success');
      const target = safeReturnPath(window.sessionStorage.getItem('mosaic:auth:return-to'));
      window.sessionStorage.removeItem('mosaic:auth:return-to');
      window.location.replace(target);
    }).catch(() => { if (active) setStatus('unavailable'); });
    return () => { active = false; };
  }, [attempt, client, failure, linkRequired]);

  const displayed = !client && !failure && state.status === 'unavailable' ? 'unavailable' : status;
  const signIn = '/auth?redirect=' + encodeURIComponent(returnTo);
  return <div className="site-container py-12 sm:py-20">
    <section className="site-account-panel" aria-labelledby="callback-title">
      <h1 id="callback-title" className="site-title text-[2rem]" role={displayed === 'checking' ? 'status' : undefined} aria-live="polite">
        <SiteText copy={copy} label={`auth.callback.${displayed}`} />
      </h1>
      {displayed !== 'checking' && <div className="mt-5 flex flex-wrap gap-2">
        {displayed === 'unavailable' && (failure || !client
          ? <SiteButton asChild><a href={signIn}>{copy['site.retry']}</a></SiteButton>
          : <SiteButton type="button" onClick={() => setAttempt(value => value + 1)}>{copy['site.retry']}</SiteButton>)}
        {(displayed === 'cancelled' || displayed === 'expired') && <SiteButton asChild><AppLink href={signIn}>{copy['site.signIn']}</AppLink></SiteButton>}
        <SiteButton asChild variant="outline"><AppLink href={returnTo}>{copy[displayed === 'success' ? 'auth.callback.continue' : 'auth.back']}</AppLink></SiteButton>
      </div>}
    </section>
  </div>;
}
