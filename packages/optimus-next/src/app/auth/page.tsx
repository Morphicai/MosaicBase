'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthPanel } from '@optimus/auth-ui';
import { usePortalAuthAppearance } from '../../lib/auth-appearance';

function safeReturnPath(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

function AuthPageInner() {
  const appearance = usePortalAuthAppearance();
  const searchParams = useSearchParams();
  const returnTo = safeReturnPath(searchParams.get('redirect'));
  const mode = searchParams.get('mode') === 'register' ? 'register' : 'login';

  return (
    <section aria-label="Sign in" className="min-h-screen bg-background px-4 py-14">
      <AuthPanel
        appearance={appearance}
        title="Welcome to Morphix"
        initialMode={mode}
        onSuccess={() => { window.location.assign(returnTo); }}
        onRedirect={(authorizationUrl) => {
          window.sessionStorage.setItem('optimus:auth:return-to', returnTo);
          window.location.assign(authorizationUrl);
        }}
      />
    </section>
  );
}

export default function AuthPage() {
  return <Suspense fallback={<div className="min-h-screen px-4 py-14">Loading sign-in methods…</div>}><AuthPageInner /></Suspense>;
}
