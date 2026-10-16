'use client';

import { AuthPanel } from '@mosaic-base/auth-ui';

export default function LoginEmbedPage() {
  const handleSuccess = () => {
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'optimus:login-success' }, window.location.origin);
    } else {
      window.location.assign('/');
    }
  };

  return (
    <main className="min-h-screen bg-white dark:bg-slate-950 flex items-center justify-center px-4 py-8">
      <AuthPanel
        onSuccess={handleSuccess}
        onRedirect={(url) => {
          const returnTo = window.parent !== window ? window.parent.location.pathname : '/';
          window.sessionStorage.setItem('optimus:auth:return-to', returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/');
          window.top?.location.assign(url);
        }}
      />
    </main>
  );
}
