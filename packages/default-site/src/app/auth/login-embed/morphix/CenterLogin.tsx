'use client';

import { useEffect, useState } from 'react';
import { createBrowserAuthClient } from '@mosaic-base/auth-sdk';
import { createLoginUiRegistry, type ProviderLoginProps } from '@mosaic-base/auth-ui';
import { createMosaicLoginProvider } from './morphix-login-provider';

const center = 'https://cms.dev.morphix.app';
const product = 'https://chat.dev.morphix.app';
const registry = createLoginUiRegistry();
if (createMosaicLoginProvider) {
  registry.register('morphix-login', createMosaicLoginProvider({
    authPageUrl: product + '/auth/embed', trustedOrigin: product, title: 'Sign in to Morphix',
  }));
}
const Login = registry.get('morphix-login');

export function CenterLogin({ connectionKey }: { connectionKey: string }) {
  const [props, setProps] = useState<ProviderLoginProps>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const attempt = location.hash.slice(1);
    if (!Login || location.origin !== center || window.parent === window || window.parent !== window.top ||
        !/^[A-Za-z0-9_-]{43}$/.test(attempt)) {
      setFailed(true);
      return;
    }
    try {
      if (window.parent.location.origin !== center) throw new Error();
    } catch {
      setFailed(true);
      return;
    }
    const client = createBrowserAuthClient({
      realmKey: 'default-client', applicationKey: 'client-app', apiBaseUrl: center + '/api',
      fetch(input, init) {
        // finish() verifies the browser session through this SDK instance before returning success.
        return fetch(input === center + '/api/auth/session' ? input + '?verifyCenter=1' : input, init);
      },
    });
    let active = true;
    let pending: string | undefined;
    function notify(type: 'morphix-login:success' | 'morphix-login:cancel') {
      pending = undefined;
      if (active) window.parent.postMessage({ type, attempt }, center);
    }
    async function begin() {
      const config = await client.getConfig();
      if (!active) return;
      const method = config.data?.methods.find(item => item.connectionKey === connectionKey);
      if (method?.mode !== 'custom-ui' || method.ui?.componentKey !== 'morphix-login') throw new Error();
      const result = await client.begin({ connectionKey });
      if (result.error) throw new Error();
      const { transactionId, mode, ui } = result.data;
      if (!active || mode !== 'custom-ui' || ui?.componentKey !== 'morphix-login') {
        await client.cancel(transactionId);
        throw new Error();
      }
      pending = transactionId;
      setProps({
        method, context: { transactionId, mode },
        bridge: { invoke: (action, values) => client.invoke({ transactionId, action, values }) },
        async onReady(completionTicket) {
          const completed = await client.finish({ transactionId, completionTicket });
          if (!completed.error) notify('morphix-login:success');
          return completed;
        },
        async onCancel() {
          const cancelled = await client.cancel(transactionId);
          if (!cancelled.error) notify('morphix-login:cancel');
          return cancelled;
        },
      });
    }
    void begin().catch(() => { if (active) setFailed(true); });
    return () => {
      active = false;
      if (pending) void client.cancel(pending);
      client.dispose();
    };
  }, [connectionKey]);

  if (failed || !Login) return <p role="alert">Sign-in is unavailable. Close this dialog and try again.</p>;
  return props ? <Login {...props} /> : <p role="status">Preparing sign-in…</p>;
}
