'use client';

import { AuthPanel } from '@optimus/auth-ui';
import { usePortalAuthAppearance } from '../../../lib/auth-appearance';

export default function LoginEmbedPage() {
  const appearance = usePortalAuthAppearance();
  const handleSuccess = () => {
    if (window.parent !== window) {
      window.parent.postMessage({ type: 'optimus:login-success' }, window.location.origin);
    } else {
      window.location.assign('/');
    }
  };

  return (
    <section aria-label="Sign in" className="min-h-screen bg-background flex items-center justify-center px-4 py-8">
      <AuthPanel
        appearance={appearance}
        onSuccess={handleSuccess}
        onRedirect={(url) => {
          const returnTo = window.parent !== window ? window.parent.location.pathname : '/';
          window.sessionStorage.setItem('optimus:auth:return-to', returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/');
          window.top?.location.assign(url);
        }}
      />
    </section>
  );
}
