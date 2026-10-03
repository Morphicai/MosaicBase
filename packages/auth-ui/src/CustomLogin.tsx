'use client';
import { Suspense, useEffect, useRef, useState } from 'react';
import type { AuthClient, AuthMethod, AuthResult, AuthUser } from '@optimus/auth-sdk';
import type { LoginUiRegistry, ProviderLoginProps } from './login-ui-registry';

const cancelled = <T,>(): AuthResult<T> => ({ data: null, error: { code: 'login_cancelled', message: 'This login interaction is no longer active', status: null, retryable: false } });
/** Owns only a transaction's lifetime and verified handoff, never supplier steps or inputs. */
export function CustomLogin({ client, method, registry, onSuccess, onBusy }: {
  client: AuthClient | null; method: AuthMethod; registry?: LoginUiRegistry;
  onSuccess?: (user: AuthUser) => void; onBusy?(busy: boolean): void;
}) {
  const Component = method.ui ? registry?.get(method.ui.componentKey) : null;
  const [transactionId, setTransactionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const instance = useRef<{ active: boolean; id: string | null; finishing: boolean }>({ active: false, id: null, finishing: false });
  const callbacks = useRef({ onSuccess, onBusy }); callbacks.current = { onSuccess, onBusy };
  useEffect(() => {
    if (!client || !Component) return;
    const current = { active: true, id: null as string | null, finishing: false }; instance.current = current;
    setTransactionId(null); setError(null);
    void client.begin({ connectionKey: method.connectionKey }).then(async result => {
      if (result.error) { if (current.active) setError(result.error.message); return; }
      current.id = result.data.transactionId;
      if (!current.active) { await client.cancel(current.id); return; }
      if (result.data.mode !== 'custom-ui' || result.data.ui?.componentKey !== method.ui?.componentKey) {
        await client.cancel(current.id); setError('The login component does not match this transaction'); return;
      }
      setTransactionId(current.id);
    });
    return () => {
      current.active = false;
      if (current.id && !current.finishing) void client.cancel(current.id);
    };
  }, [client, method.connectionKey, method.ui?.componentKey, Component, revision]);

  if (!Component) return <p role="alert">This login component is not installed: {method.ui?.componentKey || 'unknown'}.</p>;
  if (error) return <div role="alert"><p>{error}</p><button type="button" onClick={() => setRevision(value => value + 1)}>Try again</button></div>;
  if (!client || !transactionId) return <p role="status">Loading sign-in component…</p>;
  const current = instance.current;
  const props: ProviderLoginProps = {
    method, context: { transactionId, mode: 'custom-ui' },
    bridge: { invoke: async (action, values) => {
      if (!current.active || current.finishing) return cancelled();
      const result = await client.invoke({ transactionId, action, values });
      if (!current.active) { await client.cancel(transactionId); return cancelled(); }
      return result;
    } },
    onReady: async completionTicket => {
      if (!current.active || current.finishing) return cancelled();
      current.finishing = true; callbacks.current.onBusy?.(true);
      try {
        const result = await client.finish({ transactionId, completionTicket });
        if (!current.active) return cancelled();
        if (result.error) setError(result.error.message);
        else callbacks.current.onSuccess?.(result.data.user);
        return result;
      } finally { current.finishing = false; callbacks.current.onBusy?.(false); }
    },
    onCancel: async () => {
      if (!current.active || current.finishing) return cancelled();
      const result = await client.cancel(transactionId);
      if (!result.error) { current.active = false; setTransactionId(null); setError('Login cancelled'); }
      return result;
    },
  };
  return <Suspense fallback={<p role="status">Loading sign-in component…</p>}><Component {...props} /></Suspense>;
}
