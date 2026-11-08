'use client';

import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { AuthPanel } from '@mosaic-base/auth-ui';
import { BRAND_NAME } from "@mosaic-base/brand";
import { Logo } from '@mosaic-base/site-kit/ui';
import { safeReturnPath } from '@mosaic-base/site-kit';

function AuthPageInner() {
  const searchParams = useSearchParams();
  const returnTo = safeReturnPath(searchParams.get('redirect'));
  const mode = searchParams.get('mode') === 'register' ? 'register' : 'login';

  return (
    <main className="min-h-screen bg-[#f6f8fc] dark:bg-slate-950 px-4 py-14">
      <div className="mb-8 flex items-center justify-center gap-3 text-slate-950 dark:text-white">
        <Logo size={40} /><span className="text-xl font-semibold tracking-tight">{BRAND_NAME}</span>
      </div>
      <AuthPanel
        appearance={{ theme: 'system' }}
        title={`Welcome to ${BRAND_NAME}`}
        initialMode={mode}
        identifierFirst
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
