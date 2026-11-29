'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@mosaic-base/auth-ui';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { LogOut, RefreshCw } from 'lucide-react';
import { AppLink, SiteButton as Button } from '@mosaic-base/site-kit/ui';

export const signInPath = '/auth?redirect=/profile';

export default function ProfileClient({ locale, copy }: { locale: string; copy: PublicSiteCopy }) {
  const { client, state } = useAuth();
  const router = useRouter();
  const user = state.status === 'authenticated' ? state.user : null;
  useEffect(() => { if (state.status === 'anonymous') router.replace(signInPath); }, [state.status, router]);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function run(signOut = false) {
    if (!client || pending.current) return;
    pending.current = true;
    setBusy(true);
    setFailed(false);
    try {
      if (signOut) {
        const result = await client.signOut();
        if (result.error) setFailed(true);
        else router.replace(signInPath);
      } else {
        const result = await client.getUser();
        if (result.error) setFailed(true);
        else if (!result.data.user) router.replace(signInPath);
      }
    } catch {
      setFailed(true);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  if (!user) {
    const unavailable = state.status === 'unavailable' || failed;
    return <section className="site-container py-12 sm:py-20" aria-labelledby="profile-status">
      <h1 className="site-title" id="profile-status">{copy['profile.title']}</h1>
      <p className="site-lead mt-3" role={unavailable ? 'alert' : 'status'}>{copy[unavailable ? 'auth.sessionUnavailable' : 'auth.callback.checking']}</p>
      {unavailable && <div className="mt-6 flex flex-wrap gap-2">
        {client && <Button type="button" disabled={busy} onClick={() => void run()}>{copy['site.retry']}</Button>}
        <Button asChild variant="outline"><AppLink href={signInPath}>{copy['site.signIn']}</AppLink></Button>
      </div>}
    </section>;
  }

  const registered = user.createdAt ? new Date(user.createdAt) : null;
  const values = [
    ['auth.username', user.username], ['profile.nickname', user.nickname],
    ['auth.email', user.email], ['auth.phone', user.phone],
    ['profile.created', registered && Number.isFinite(registered.valueOf()) ? registered.toLocaleDateString(locale, { dateStyle: 'medium', timeZone: 'UTC' }) : null],
    ['profile.id', user.userId],
  ] as const;
  const name = user.nickname || user.username || user.email || user.phone || copy['profile.title'];

  return <section className="site-container py-12 sm:py-20" aria-labelledby="profile-title">
    <h1 id="profile-title" className="site-title">{copy['profile.title']}</h1>
    <p className="site-lead mt-3">{copy['profile.description']}</p>
    <section className="mt-9 max-w-2xl border-t border-border pt-5">
      <h2 className="text-xl font-semibold [overflow-wrap:anywhere]"><bdi>{name}</bdi></h2>
      <dl className="mb-6 mt-4">{values.map(([label, value]) => value && <div key={label} className="grid gap-1 border-b border-border py-3 text-sm sm:grid-cols-[10rem_minmax(0,1fr)]">
        <dt className="text-muted-foreground" lang={copy.fallbackLocales?.[label]}>{copy[label]}</dt>
        <dd className="[overflow-wrap:anywhere]"><bdi>{value}</bdi></dd>
      </div>)}</dl>
      {failed && <p role="alert" className="my-4 text-sm text-muted-foreground">{copy['auth.sessionUnavailable']}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={busy || !client} onClick={() => void run()}><RefreshCw aria-hidden />{copy['profile.reload']}</Button>
        <Button type="button" variant="ghost" disabled={busy || !client} onClick={() => void run(true)}><LogOut aria-hidden />{copy['site.signOut']}</Button>
      </div>
    </section>
  </section>;
}
