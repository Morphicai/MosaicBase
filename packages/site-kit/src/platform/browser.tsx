'use client';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createModuleLoader, startShell } from '@mosaic-base/shell/bootstrap';
import type { Bootstrap, Shell, Subject } from '@mosaic-base/shell';
import { AuthProvider } from '@mosaic-base/auth-ui';
import type { AuthClient, AuthPublicConfig, AuthState, createAuthShellHost } from '@mosaic-base/auth-sdk';
import { usePathname, useSearchParams } from 'next/navigation';
import type { BrowserCapabilities } from './contracts';
import Button from '../components/Button';
import { pageLanguage } from '../lib/locale';
import { uiText } from '../lib/ui-text';

interface Runtime {
  getSdk<K extends keyof BrowserCapabilities>(key: K): Promise<BrowserCapabilities[K]>;
  enableAuth(): void;
  epoch: number;
}
const Context = createContext<Runtime | null>(null);
let loader: ReturnType<typeof createModuleLoader> | undefined;
function deferred() {
  let resolve!: (shell: Shell) => void, reject!: (error: unknown) => void;
  const promise = new Promise<Shell>((yes, no) => { resolve = yes; reject = no; });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

/** App UI stays mounted while an optional browser capability loads or fails. */
export function SiteRuntime({ bootstrap, realmKey, initialState, initialConfig, defaultLanguage, children }: {
  bootstrap: Bootstrap; realmKey: string; initialState: AuthState; initialConfig?: AuthPublicConfig; defaultLanguage?: string; children: ReactNode;
}) {
  const pathname = usePathname() || '';
  const query = useSearchParams();
  const text = uiText(pageLanguage(pathname, query) || defaultLanguage);
  const [authEnabled, enable] = useState(initialState.status === 'authenticated' || pathname.startsWith('/auth') || pathname === '/profile');
  const [auth, setAuth] = useState<AuthClient | null>(null), [failed, setFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const retryPending = useRef(false);
  const [epoch, bump] = useState(0), [attempt, retry] = useState(0);
  const pending = useRef<ReturnType<typeof deferred> | null>(null);
  pending.current ??= deferred();
  const getSdk = useCallback(async <K extends keyof BrowserCapabilities>(key: K): Promise<BrowserCapabilities[K]> => {
    // 宿主重建(auth 状态翻转/StrictMode 双挂载)会 reject 在途读取("Application
    // scope retired");这不是调用方的错误——等下一代宿主就绪后重试,只有当前代
    // 自身失败或重试耗尽才抛出。
    for (let attempt = 0; ; attempt++) {
      const target = pending.current!;
      try {
        const shell = await target.promise;
        return (shell.getSdk as (key: string) => Promise<BrowserCapabilities[K]>)(key);
      } catch (error) {
        if (attempt >= 2 || pending.current === target) throw error;
      }
    }
  }, []);
  useEffect(() => { if (pathname.startsWith('/auth') || pathname === '/profile') enable(true); }, [pathname]);
  useEffect(() => {
    let active = true, current: Shell | undefined, host: ReturnType<typeof createAuthShellHost> | undefined;
    let generation = 0;
    const previous = pending.current!;
    const ready = deferred(); pending.current = ready;
    void ready.promise.then(previous.resolve, previous.reject);
    setAuth(null);
    const readyState = () => {
      if (!active) return;
      retryPending.current = false; setRetrying(false); setFailed(false);
    };
    const failedState = () => {
      if (!active) return;
      retryPending.current = false; setRetrying(false); setFailed(true);
    };
    loader ??= createModuleLoader({ target: 'browser' });
    const start = (subject: Subject) => {
      const scope = ++generation;
      return startShell({ bootstrap, loader: loader!, host: {
        apiBaseUrl: new URL('/api', location.origin).href, subject,
        ...(bootstrap.bindings['platform.storage'] ? { storageArea: localStorage } : {}),
        httpPolicies: { 'auth.client': { credentials: 'same-origin' } }, capabilityOptions: { 'auth.client': { realmKey } },
      }, report: (_capability, status) => { if (scope === generation && status === 'error') failedState(); } });
    };
    const failed = (reason: unknown) => {
      if (!active) return;
      pending.current!.reject(reason); failedState();
    };
    (async () => {
      if (authEnabled) {
        const selected = bootstrap.modules[bootstrap.bindings['auth.client']];
        if (!selected) throw new Error('This application has no Auth capability');
        const module = await loader!.load(selected) as { createAuthShellHost: typeof createAuthShellHost };
        if (!active) return;
        let hasReady = false;
        host = module.createAuthShellHost({ realmKey, start,
          onPending: () => { if (active) { generation++; setAuth(null); if (hasReady) { pending.current = deferred(); hasReady = false; } } },
          onError: failed,
          onReady: (shell, client) => {
            if (!active) return;
            current = shell; pending.current!.resolve(shell);
            const selected = deferred(); selected.resolve(shell); pending.current = selected;
            hasReady = true; readyState(); setAuth(client); bump(value => value + 1);
          },
        });
        await host.start();
      } else {
        const shell = await start({ realmKey, userId: null });
        current = shell;
        if (!active) { await shell.dispose(); return; }
        ready.resolve(shell); readyState(); bump(value => value + 1);
      }
    })().catch(failed);
    return () => { active = false; ready.reject(new Error('Application scope retired')); if (host) void host.dispose(); else void current?.dispose(); };
  }, [bootstrap, realmKey, authEnabled, attempt]);
  return <Context.Provider value={{ getSdk, enableAuth: () => enable(true), epoch }}>
    <AuthProvider client={auth} realmKey={realmKey} initialState={initialState} initialConfig={initialConfig}>
      {(failed || retrying) && <div data-testid="site-capability-notice" role={retrying ? 'status' : 'alert'} aria-busy={retrying} className="border-b border-border bg-muted text-foreground">
        <div className="mx-auto flex max-w-7xl flex-col items-start gap-3 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="min-w-0 break-words">{retrying ? text.capabilitiesReconnecting : text.capabilitiesUnavailable}</p>
          <Button type="button" variant="outline" size="sm" className="shrink-0" loading={retrying} onClick={() => {
            if (retryPending.current) return;
            retryPending.current = true; setRetrying(true); retry(value => value + 1);
          }}>{retrying ? text.capabilitiesRetrying : text.capabilitiesRetry}</Button>
        </div>
      </div>}
      {children}
    </AuthProvider>
  </Context.Provider>;
}
export function useSiteRuntime() { const value = useContext(Context); if (!value) throw new Error('SiteRuntime is missing'); return value; }
