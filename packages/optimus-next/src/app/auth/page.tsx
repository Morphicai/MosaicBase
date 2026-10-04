'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthPanel } from '@optimus/auth-ui';

function safeReturnPath(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

function AuthPageInner() {
  const searchParams = useSearchParams();
  const returnTo = safeReturnPath(searchParams.get('redirect'));
  const mode = searchParams.get('mode') === 'register' ? 'register' : 'login';

  return (
    <main className="min-h-screen bg-[#f6f8fc] dark:bg-slate-950 px-4 py-14">
      <AuthPanel
        appearance={{ theme: 'system' }}
        title="Welcome to Optimus"
        initialMode={mode}
        onSuccess={() => { window.location.assign(returnTo); }}
        onRedirect={(authorizationUrl) => {
          window.sessionStorage.setItem('optimus:auth:return-to', returnTo);
          window.location.assign(authorizationUrl);
        }}
      />
    </main>
  );
}

export default function AuthPage() {
  return <Suspense fallback={<main className="min-h-screen px-4 py-14">Loading sign-in methods…</main>}><AuthPageInner /></Suspense>;
}
