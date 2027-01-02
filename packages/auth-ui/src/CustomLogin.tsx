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
  const hasMf = !!(props.method.ui?.mfCapability && props.method.ui?.mfExpose);
  if (!props.method.ui || (!hasLocal && !hasMf)) return <p role="alert">{props.messages?.['auth.customMissing'] || 'This sign-in component is not installed in this application. Choose another method.'}</p>;
  // Unmount the transaction owner on rendering failure so its cleanup cancels the old interaction.
  return <LoginBoundary key={revision} messages={props.messages} onRetry={() => setRevision(value => value + 1)}>
    <Suspense fallback={<Loading messages={props.messages} />}><TransactionLogin {...props} /></Suspense>
  </LoginBoundary>;
}

function MountableRemoteView({ remote, loginProps }: {
  remote: Extract<LoadedMfAuthRemote, { kind: 'mountable' }>['remote'];
  loginProps: ProviderLoginProps;
}) {
  const host = useRef<HTMLDivElement>(null);
  const propsRef = useRef(loginProps);
  propsRef.current = loginProps;

  useEffect(() => {
    const element = host.current;
    if (!element) return;
    const stableProps: ProviderLoginProps = {
      get method() { return propsRef.current.method; },
      get context() { return propsRef.current.context; },
      bridge: { invoke: (action, values) => propsRef.current.bridge.invoke(action, values) },
      onReady: ticket => propsRef.current.onReady(ticket),
      onCancel: () => propsRef.current.onCancel(),
    };
    const unmount = remote.mount(element, stableProps);
    return () => { unmount?.(); };
  }, [remote, loginProps.context.transactionId]);

  return <div ref={host} />;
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
    const hasMf = !!(method.ui?.mfCapability && method.ui?.mfExpose);
    if (!client || (!LocalComponent && !hasMf)) return;
    const current = { active: true, id: null as string | null, finishing: false }; instance.current = current;
    setTransactionId(null); setError(null);
    const remotePromise = !LocalComponent && hasMf && method.ui
      ? loadMfLoginRemote(method.ui)
      : Promise.resolve(null);
    let failed = false;
    const beginPromise = client.begin({ connectionKey: method.connectionKey }).then(async result => {
      if (result.error) throw new Error(result.error.message);
      const id = result.data.transactionId;
      if (!current.active || failed) {
        await client.cancel(id).catch(() => {});
        return null;
      }
      if (result.data.mode !== 'custom-ui' || result.data.ui?.componentKey !== method.ui?.componentKey) {
        await client.cancel(id).catch(() => {});
        throw new Error('The login component does not match this transaction');
      }
      current.id = id;
      return id;
    });
    void Promise.allSettled([beginPromise, remotePromise]).then(async ([beginRes, remoteRes]) => {
      if (!current.active) return;
      if (beginRes.status === 'rejected' || remoteRes.status === 'rejected' || !beginRes.value) {
        failed = true;
        if (current.id) {
          const id = current.id;
          current.id = null;
          await client.cancel(id).catch(() => {});
        }
        const reason = beginRes.status === 'rejected' ? beginRes.reason : remoteRes.status === 'rejected' ? remoteRes.reason : null;
        setError(reason instanceof Error ? reason.message : 'Unable to start this sign-in method. Please try again.');
        return;
      }
      if (remoteRes.value) setMfRemote(remoteRes.value);
      setTransactionId(beginRes.value);
    });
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
    return <MountableRemoteView remote={mfRemote.remote} loginProps={props} />;
  }
  return null;
}
