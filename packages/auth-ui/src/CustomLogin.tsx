'use client';
import { Component as ReactComponent, Suspense, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AuthClient, AuthMethod, AuthResult, AuthUser } from '@mosaic-base/auth-sdk';
import type { LoginUiRegistry, ProviderLoginProps } from './login-ui-registry';
import { loadMfLoginRemote, type LoadedMfAuthRemote } from './mf-login-loader';

const cancelled = <T,>(): AuthResult<T> => ({ data: null, error: { code: 'login_cancelled', message: 'This login interaction is no longer active', status: null, retryable: false } });
/** Owns only a transaction's lifetime and verified handoff, never supplier steps or inputs. */
interface CustomLoginProps {
  client: AuthClient | null; method: AuthMethod; registry?: LoginUiRegistry;
  messages?: Readonly<Record<string, string>>;
  onSuccess?: (user: AuthUser) => void; onBusy?(busy: boolean): void; onCancelled?(): void;
}
function Loading({ messages }: Pick<CustomLoginProps, 'messages'>) {
  return <p role="status" aria-live="polite" style={{ color: 'var(--auth-muted-color)', padding: '24px 0' }}>{messages?.['auth.customLoading'] || 'Loading sign-in component…'}</p>;
}
const retryStyle = { minHeight: 44, padding: '10px 16px', border: '1px solid var(--auth-border-color)', borderRadius: 'var(--auth-border-radius)', color: 'var(--auth-text-color)', background: 'var(--auth-input-background-color)', cursor: 'pointer' };
class LoginBoundary extends ReactComponent<{ children: ReactNode; onRetry(): void; messages?: Readonly<Record<string, string>> }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    const { messages, onRetry } = this.props;
    return this.state.failed ? <div role="alert"><p>{messages?.['auth.customFailed'] || 'This sign-in component could not be loaded. Try again or choose another method.'}</p><button type="button" style={retryStyle} onClick={onRetry}>{messages?.['site.retry'] || 'Try again'}</button></div> : this.props.children;
  }
}

export function CustomLogin(props: CustomLoginProps) {
  const [revision, setRevision] = useState(0);
  const hasLocal = !!(props.method.ui && props.registry?.get(props.method.ui.componentKey));
  const hasMf = !!props.method.ui?.mfCapability;
  if (!props.method.ui || (!hasLocal && !hasMf)) return <p role="alert">{props.messages?.['auth.customMissing'] || 'This sign-in component is not installed in this application. Choose another method.'}</p>;
  // Unmount the transaction owner on rendering failure so its cleanup cancels the old interaction.
  return <LoginBoundary key={revision} messages={props.messages} onRetry={() => setRevision(value => value + 1)}>
    <Suspense fallback={<Loading messages={props.messages} />}><TransactionLogin {...props} /></Suspense>
  </LoginBoundary>;
}

function MountableRemoteView({ remote, bridge, onReady, messages }: {
  remote: Extract<LoadedMfAuthRemote, { kind: 'mountable' }>['remote'];
  bridge: ProviderLoginProps['bridge'];
  onReady: ProviderLoginProps['onReady'];
  messages?: Readonly<Record<string, string>>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    let active = true;
    let unmount: (() => void) | undefined;
    let finishing = false;
    setError(null);
    setLoading(true);

    async function start(target: HTMLDivElement) {
      const prepared = await bridge.invoke('prepare', {});
      if (!active) return;
      if (prepared.error) {
        setError(prepared.error.message);
        setLoading(false);
        return;
      }
      const payload = prepared.data?.data;
      if (!payload || typeof payload !== 'object' || !('challengeId' in payload) || typeof payload.challengeId !== 'string') {
        setError('Sign-in could not be prepared.');
        setLoading(false);
        return;
      }
      const challenge = payload.challengeId;
      unmount = remote.mount(target, {
        challenge,
        onReady: () => {
          if (!active || finishing) return;
          finishing = true;
          void (async () => {
            const authResult = await bridge.invoke('authenticate', { challengeId: challenge });
            if (!active) return;
            const ticket = authResult.data?.completionTicket;
            if (authResult.error || !ticket) {
              finishing = false;
              setError(authResult.error?.message || 'Sign-in could not be completed.');
              return;
            }
            const completed = await onReady(ticket);
            if (!active) return;
            if (completed.error) {
              finishing = false;
              setError(completed.error.message);
            }
          })().catch(() => {
            if (active) {
              finishing = false;
              setError('Sign-in could not be completed.');
            }
          });
        },
        onError: message => {
          if (active) {
            setError(message || 'Sign-in failed.');
            setLoading(false);
          }
        },
      });
      setLoading(false);
    }

    void start(element).catch(() => {
      if (active) {
        setError('Unable to start sign-in. Please try again.');
        setLoading(false);
      }
    });

    return () => {
      active = false;
      unmount?.();
    };
  }, [remote, bridge, onReady, retryKey]);

  if (error) {
    return <div role="alert">
      <p>{messages?.['auth.error'] || error}</p>
      <button type="button" style={retryStyle} onClick={() => setRetryKey(v => v + 1)}>{messages?.['site.retry'] || 'Try again'}</button>
    </div>;
  }
  return <>
    {loading && <Loading messages={messages} />}
    <div ref={host} />
  </>;
}

function TransactionLogin({ client, method, registry, messages, onSuccess, onBusy, onCancelled }: CustomLoginProps) {
  const LocalComponent = method.ui ? registry?.get(method.ui.componentKey) : null;
  const [mfRemote, setMfRemote] = useState<LoadedMfAuthRemote | null>(null);
  const [transactionId, setTransactionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const instance = useRef<{ active: boolean; id: string | null; finishing: boolean }>({ active: false, id: null, finishing: false });
  const callbacks = useRef({ onSuccess, onBusy, onCancelled }); callbacks.current = { onSuccess, onBusy, onCancelled };
  useEffect(() => {
    if (!client || (!LocalComponent && !method.ui?.mfCapability)) return;
    const current = { active: true, id: null as string | null, finishing: false }; instance.current = current;
    setTransactionId(null); setError(null);
    const remotePromise = !LocalComponent && method.ui?.mfCapability
      ? loadMfLoginRemote(method.ui)
      : Promise.resolve(null);
    void Promise.all([
      client.begin({ connectionKey: method.connectionKey }),
      remotePromise,
    ]).then(async ([result, loaded]) => {
      if (result.error) { if (current.active) setError(result.error.message); return; }
      current.id = result.data.transactionId;
      if (!current.active) { await client.cancel(current.id); return; }
      if (result.data.mode !== 'custom-ui' || result.data.ui?.componentKey !== method.ui?.componentKey) {
        await client.cancel(current.id); setError('The login component does not match this transaction'); return;
      }
      if (loaded) setMfRemote(loaded);
      setTransactionId(current.id);
    }).catch(() => { if (current.active) setError('Unable to start this sign-in method. Please try again.'); });
    return () => {
      current.active = false;
      if (current.id && !current.finishing) void client.cancel(current.id);
    };
  }, [client, method.connectionKey, method.ui?.componentKey, method.ui?.mfCapability, method.ui?.mfExpose, LocalComponent, revision]);

  if (!LocalComponent && !method.ui?.mfCapability) return null;
  if (error) return <div role="alert"><p>{messages?.['auth.error'] || error}</p><button type="button" style={retryStyle} onClick={() => setRevision(value => value + 1)}>{messages?.['site.retry'] || 'Try again'}</button></div>;
  if (!client || !transactionId || (!LocalComponent && !mfRemote)) return <Loading messages={messages} />;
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
  if (LocalComponent) return <LocalComponent {...props} />;
  if (mfRemote?.kind === 'component') {
    const RemoteComponent = mfRemote.Component;
    return <RemoteComponent {...props} />;
  }
  if (mfRemote?.kind === 'mountable') {
    return <MountableRemoteView remote={mfRemote.remote} bridge={props.bridge} onReady={props.onReady} messages={messages} />;
  }
  return null;
}
