'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { AuthPanel } from '@mosaic-base/auth-ui';
import { uiText } from '../../lib/ui-text';

type AuthMode = 'login' | 'register';

export default function AuthDialog({ mode, language, onClose }: { mode: AuthMode; language?: string; onClose: () => void }) {
  const text = uiText(language);
  const title = mode === 'register' ? text.createAccount : text.signInTitle;
  const dialogRef = useRef<HTMLDialogElement>(null);
  const router = useRouter();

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
      aria-label={title}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-[420px] overflow-y-auto rounded-2xl border-0 bg-transparent p-0 shadow-none backdrop:bg-slate-950/65"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div className="relative">
        <button
          type="button"
          aria-label={text.closeSignInDialog}
          onClick={onClose}
          className="absolute right-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
        >
          <span aria-hidden="true" className="text-2xl leading-none">×</span>
        </button>
        <AuthPanel
          appearance={{ theme: 'system' }}
          title={title}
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
