'use client';
import { Component as ReactComponent, Suspense, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AuthClient, AuthMethod, AuthResult, AuthUser } from '@mosaic-base/auth-sdk';
import type { LoginUiRegistry, ProviderLoginProps } from './login-ui-registry';

const cancelled = <T,>(): AuthResult<T> => ({ data: null, error: { code: 'login_cancelled', message: 'This login interaction is no longer active', status: null, retryable: false } });
/** Owns only a transaction's lifetime and verified handoff, never supplier steps or inputs. */
interface CustomLoginProps {
  client: AuthClient | null; method: AuthMethod; registry?: LoginUiRegistry;
  onSuccess?: (user: AuthUser) => void; onBusy?(busy: boolean): void; onCancelled?(): void;
}
const loading = <p role="status" aria-live="polite" style={{ color: 'var(--auth-muted-color)', padding: '24px 0' }}>Loading sign-in component…</p>;
const retryStyle = { minHeight: 44, padding: '10px 16px', border: '1px solid var(--auth-border-color)', borderRadius: 'var(--auth-border-radius)', color: 'var(--auth-text-color)', background: 'var(--auth-input-background-color)', cursor: 'pointer' };
class LoginBoundary extends ReactComponent<{ children: ReactNode; onRetry(): void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <div role="alert"><p>This sign-in component could not be loaded. Try again or choose another method.</p><button type="button" style={retryStyle} onClick={this.props.onRetry}>Try again</button></div> : this.props.children;
  }
}

export function CustomLogin(props: CustomLoginProps) {
  const [revision, setRevision] = useState(0);
  if (!props.method.ui || !props.registry?.get(props.method.ui.componentKey)) return <p role="alert">This sign-in component is not installed in this application. Choose another method.</p>;
  // Unmount the transaction owner on rendering failure so its cleanup cancels the old interaction.
  return <LoginBoundary key={revision} onRetry={() => setRevision(value => value + 1)}>
    <Suspense fallback={loading}><TransactionLogin {...props} /></Suspense>
  </LoginBoundary>;
}

function TransactionLogin({ client, method, registry, onSuccess, onBusy, onCancelled }: CustomLoginProps) {
  const Component = method.ui ? registry?.get(method.ui.componentKey) : null;
  const [transactionId, setTransactionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const instance = useRef<{ active: boolean; id: string | null; finishing: boolean }>({ active: false, id: null, finishing: false });
  const callbacks = useRef({ onSuccess, onBusy, onCancelled }); callbacks.current = { onSuccess, onBusy, onCancelled };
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
    }).catch(() => { if (current.active) setError('Unable to start this sign-in method. Please try again.'); });
    return () => {
      current.active = false;
      if (current.id && !current.finishing) void client.cancel(current.id);
    };
  }, [client, method.connectionKey, method.ui?.componentKey, Component, revision]);

  if (!Component) return null;
  if (error) return <div role="alert"><p>{error}</p><button type="button" style={retryStyle} onClick={() => setRevision(value => value + 1)}>Try again</button></div>;
  if (!client || !transactionId) return loading;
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
      if (!result.error) { current.active = false; current.id = null; callbacks.current.onCancelled?.(); }
      return result;
    },
  };
  return <Component {...props} />;
}
