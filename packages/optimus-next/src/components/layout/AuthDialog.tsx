'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { AuthPanel } from '@optimus/auth-ui';
import { usePortalAuthAppearance } from '../../lib/auth-appearance';

type AuthMode = 'login' | 'register';

export default function AuthDialog({ mode, onClose }: { mode: AuthMode; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const router = useRouter();
  const appearance = usePortalAuthAppearance();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (!dialog.open) dialog.showModal();
    return () => {
      document.body.style.overflow = previousOverflow;
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-label={mode === 'register' ? 'Create account' : 'Sign in'}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[420px] overflow-y-auto rounded-2xl border-0 bg-transparent p-0 shadow-none backdrop:bg-slate-950/65"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="relative">
        <button
          type="button"
          aria-label="Close sign-in dialog"
          onClick={onClose}
          className="absolute right-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <span aria-hidden="true" className="text-2xl leading-none">×</span>
        </button>
        <AuthPanel
          appearance={appearance}
          title={mode === 'register' ? 'Create account' : 'Sign in'}
          initialMode={mode}
          onSuccess={() => { onClose(); router.refresh(); }}
          onRedirect={(authorizationUrl) => {
            const returnTo = window.location.pathname + window.location.search + window.location.hash;
            window.sessionStorage.setItem('optimus:auth:return-to', returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/');
            window.location.assign(authorizationUrl);
          }}
        />
      </div>
    </dialog>
  );
}
