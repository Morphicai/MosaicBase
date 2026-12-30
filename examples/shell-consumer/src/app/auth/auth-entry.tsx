'use client';
import { useEffect, useState } from 'react';
import { AuthPanel, AuthProvider, useAuth } from '@mosaic-base/auth-ui';
import { createModuleLoader, getOfficialSdk, officialCapability, officialModule, startShell } from '@mosaic-base/shell/bootstrap';
import type { Bootstrap, Shell } from '@mosaic-base/shell';
import type { AuthClient, AuthPublicConfig, AuthState } from '@mosaic-base/auth-sdk';
import type { createAuthShellHost } from '@mosaic-base/auth-sdk';

let loader: ReturnType<typeof createModuleLoader> | undefined;
export function AuthEntry(props: { bootstrap: Bootstrap; realmKey: string; initialState: AuthState; initialConfig?: AuthPublicConfig }) {
  const [ready, setReady] = useState<{ shell: Shell; auth: AuthClient }>();
  const [started, setStarted] = useState(false);
  const [error, setError] = useState(''), [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true, host: ReturnType<typeof createAuthShellHost> | undefined;
    loader ??= createModuleLoader({ target: 'browser' });
    const authCapability = officialCapability(props.bootstrap, 'mosaic.auth');
    setStarted(true);
    setReady(undefined); setError('');
    (async () => {
      const definition = officialModule(props.bootstrap, 'mosaic.auth');
      if (!definition?.enabled) throw new Error('Auth unavailable');
      const module = await loader!.load(definition) as { createAuthShellHost: typeof createAuthShellHost };
      if (!active) return;
      host = module.createAuthShellHost({ realmKey: props.realmKey, authCapability,
        start: subject => startShell({ bootstrap: props.bootstrap, loader: loader!, host: {
          apiBaseUrl: new URL('/api', location.origin).href, storageArea: localStorage, subject,
          httpPolicies: { [authCapability]: { credentials: 'same-origin' } },
          capabilityOptions: { [authCapability]: { realmKey: props.realmKey } },
        } }),
        onReady: (shell, auth) => { if (active) { setError(''); setReady({ shell, auth }); } },
        onPending: () => { if (active) setReady(undefined); },
        onError: reason => { if (active) setError(reason instanceof Error ? reason.message : String(reason)); },
      });
      await host.start();
    })().catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; void host?.dispose(); };
  }, [props.bootstrap, props.realmKey, attempt]);
  const current = ready?.auth.getState();
  const snapshotCurrent = !started || current?.status === props.initialState.status && current?.user?.userId === props.initialState.user?.userId;
  const snapshot = <p>Server snapshot: <strong id="ssr-user">{snapshotCurrent ? props.initialState.user?.userId ?? props.initialState.status : 'retired'}</strong></p>;
  if (error) return <>{snapshot}<div role="alert">{error}<button onClick={() => retry(n => n + 1)}>Retry Auth</button></div></>;
  if (!ready) return <>{snapshot}<p role="status">Verifying platform session…</p></>;
  return <>{snapshot}<AuthProvider client={ready.auth} realmKey={props.realmKey} initialState={props.initialState} initialConfig={props.initialConfig}>
    <Profile shell={ready.shell} bootstrap={props.bootstrap} />
  </AuthProvider></>;
}

function Profile({ shell, bootstrap }: { shell: Shell; bootstrap: Bootstrap }) {
  const { client, state } = useAuth();
  const [message, setMessage] = useState(''), [cache, setCache] = useState('');
  async function remember() {
    const storage = (await getOfficialSdk(shell, bootstrap, 'mosaic.storage')).scope('auth-demo');
    storage.set('theme', 'dark');
    if (state.user) storage.forUser().set('draft', state.user.userId);
    setCache('Saved public theme and current user draft');
  }
  return <section className="card"><p>Browser identity: <strong id="csr-user">{state.status === 'authenticated' ? state.user?.userId : state.status}</strong></p>
    {state.status === 'anonymous' ? <AuthPanel /> : state.status === 'authenticated' ? <div>
      <p>{state.user?.username || state.user?.nickname}</p>
      <div className="toolbar">
      <button onClick={() => void client?.refreshSession()}>Refresh session</button>
      <button onClick={() => void client?.signOut()}>Sign out</button>
      <button onClick={() => void remember()}>Save scoped cache</button>
      </div>
    </div> : <p role="status">Session temporarily unavailable</p>}
    <div className="toolbar">
    <button onClick={() => void client?.getUser()}>Recheck session</button>
    <button onClick={() => void fetch('/api/auth/identifiers', { cache: 'no-store' }).then(async response => {
      const body = await response.json(); setMessage(response.ok && body.code === 200 ? 'Protected request accepted' : 'Protected request rejected');
    })}>Check protected API</button>
    </div>
    <p id="protected-result">{message}</p><p>{cache}</p>
  </section>;
}
