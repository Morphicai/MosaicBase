'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@optimus/auth-ui';

function safeReturnPath(value: string | null): string {
  return value && value.startsWith('/') && !value.startsWith('//') ? value : '/';
}

/**
 * Fixed Portal return target for an administrator-configured Realm callback.
 * It restores only a same-origin, browser-local intent saved before redirect;
 * no URL parameter can become an open redirect through this page.
 */
export default function AuthCallbackPage() {
  const [message, setMessage] = useState('Completing your secure sign-in…');
  const { client } = useAuth();

  useEffect(() => {
    if (!client) return;
    if (new URLSearchParams(window.location.search).get('auth_link') === 'required') {
      window.location.replace('/auth?auth_link=required');
      return;
    }
    let active = true;
    const complete = async () => {
      const result = await client.getUser();
      if (!active) return;
      if (result.error) {
        setMessage('The authentication service is temporarily unavailable. Refresh this page to try again.');
        return;
      }
      if (!result.data.user) {
        setMessage('Your sign-in session could not be verified. Please try again.');
        return;
      }
      const target = safeReturnPath(window.sessionStorage.getItem('optimus:auth:return-to'));
      window.sessionStorage.removeItem('optimus:auth:return-to');
      window.location.replace(target);
    };
    void complete();
    return () => { active = false; };
  }, [client]);

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top,rgba(99,102,241,0.12),transparent_42%),#fafafa] px-6 py-24 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <div className="mx-auto max-w-md border-l-2 border-primary-500 pl-6">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-primary-600">Optimus identity</p>
        <h1 className="mt-3 text-2xl font-semibold tracking-tight">Finishing sign-in</h1>
        <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">{message}</p>
      </div>
    </main>
  );
}
