'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { createBrowserLocaleHost, createModuleLoader, startShell } from '@mosaic-base/shell/bootstrap';
import { createPublicNavigationV2 } from '@mosaic-base/shell/navigation';
import type { MosaicPageMount } from '@mosaic-base/common/dist/utils/mosaic-link';
import { NavigationProvider } from '../components/MosaicLink';
import type { NavigationContext, Bootstrap, LocaleSnapshot, Shell, Subject } from '@mosaic-base/shell';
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
  restoreSiteSession: boolean;
  epoch: number;
  locale: string;
  language?: string;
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
export function SiteRuntime({ navigation, navigationMount, bootstrap, realmKey, initialState, initialConfig, initialLocale, defaultLanguage, languageFromUrl = true, restoreSiteSession = false, children }: {
  navigation?: NavigationContext; navigationMount?: MosaicPageMount; bootstrap: Bootstrap; realmKey: string; initialState: AuthState; initialConfig?: AuthPublicConfig; initialLocale?: LocaleSnapshot; defaultLanguage?: string; languageFromUrl?: boolean; restoreSiteSession?: boolean; children: ReactNode;
}) {
  const pathname = usePathname() || '';
  const query = useSearchParams();
  const [localeHost] = useState(() => createBrowserLocaleHost(initialLocale));
  const hasLocale = bootstrap.modules[bootstrap.bindings['platform.locale']]?.enabled === true;
  const locale = useSyncExternalStore(localeHost.subscribe, localeHost.getLocale, () => initialLocale?.locale ?? 'en-US');
  const language = (languageFromUrl ? pageLanguage(pathname, query) : undefined) || (hasLocale && (initialLocale || !defaultLanguage) ? locale : defaultLanguage);
  const text = uiText(language);
  // RSC refresh can deserialize an identical mapping as a new object. Keep the current Auth/Shell until the mapping changes.
  const navigationDefinition = bootstrap.modules[bootstrap.bindings['platform.navigation']];
  const navigationMajor = navigationDefinition?.contractMajor ?? 1;
  const navMapping = JSON.stringify(navigationMajor === 2 ? { version: 2, mount: navigationMount } : navigation);
  const mapping = useMemo(() => JSON.stringify(bootstrap), [bootstrap]);
  const [authEnabled, enable] = useState(restoreSiteSession || initialState.status === 'authenticated' || pathname.startsWith('/auth') || pathname === '/profile');
  const [initialVerification, setInitialVerification] = useState(() => initialState.status === 'authenticated');
  const initialSubject = useRef(initialState.status === 'authenticated' ? initialState.user?.userId : undefined);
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
    if (hasLocale && !initialLocale) void getSdk('platform.locale').catch(() => {});
  }, [hasLocale, initialLocale, getSdk, epoch]);
  useEffect(() => {
    const bootstrap = JSON.parse(mapping) as Bootstrap;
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
      initialSubject.current = undefined; setInitialVerification(false);
      retryPending.current = false; setRetrying(false); setFailed(true);
    };
    loader ??= createModuleLoader({ target: 'browser' });
    const start = (subject: Subject) => {
      const scope = ++generation;
      return startShell({ bootstrap, loader: loader!, host: {
        apiBaseUrl: new URL('/api', location.origin).href, subject,
        ...(bootstrap.bindings['platform.storage'] ? { storageArea: localStorage } : {}),
        httpPolicies: { 'auth.client': { credentials: 'same-origin' } },
        capabilityOptions: { 'platform.navigation': navMapping && JSON.parse(navMapping), 'auth.client': { realmKey }, 'platform.locale': localeHost },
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
        host = module.createAuthShellHost({ realmKey, start, initialUserId: initialSubject.current, restoreSiteSession,
          onPending: reason => {
            if (!active) return;
            if (reason === 'identity-changed') {
              initialSubject.current = undefined; setInitialVerification(false);
            }
            generation++; setAuth(null);
            if (hasReady) { pending.current = deferred(); hasReady = false; }
          },
          onError: failed,
          onReady: (shell, client) => {
            if (!active) return;
            current = shell; pending.current!.resolve(shell);
            const selected = deferred(); selected.resolve(shell); pending.current = selected;
            initialSubject.current = undefined; setInitialVerification(false);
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
  }, [mapping, navMapping, realmKey, authEnabled, attempt, localeHost, restoreSiteSession]);
  const loadNavigation = useCallback(() => getSdk('platform.navigation'), [getSdk, epoch, navMapping]);
  const loadMosaicNavigation = useMemo(() => {
    if (!navigationDefinition?.enabled || navigationMajor !== 1) return loadNavigation;
    // A registry rollback keeps the V2 Core endpoint available for modern links.
    const resolver = createPublicNavigationV2('/api', navigationMount);
    return async () => resolver;
  }, [loadNavigation, navigationDefinition?.enabled, navigationMajor, navigationMount]);
  return <Context.Provider value={{ getSdk, enableAuth: () => enable(true), restoreSiteSession, epoch, locale, language }}>
    <AuthProvider client={auth} realmKey={realmKey} initialState={initialState} initialConfig={initialConfig} locale={language} preserveInitialState={initialVerification} verifyOnAttach={false}>
      {(failed || retrying) && <div data-testid="site-capability-notice" role={retrying ? 'status' : 'alert'} aria-busy={retrying} className="border-b border-border bg-muted text-foreground">
        <div className="mx-auto flex max-w-7xl flex-col items-start gap-3 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <p className="min-w-0 break-words">{retrying ? text.capabilitiesReconnecting : text.capabilitiesUnavailable}</p>
          <Button type="button" variant="outline" size="sm" className="shrink-0" loading={retrying} onClick={() => {
            if (retryPending.current) return;
            retryPending.current = true; setRetrying(true); retry(value => value + 1);
          }}>{retrying ? text.capabilitiesRetrying : text.capabilitiesRetry}</Button>
        </div>
      </div>}
      <NavigationProvider value={loadNavigation} mosaicValue={loadMosaicNavigation}>{children}</NavigationProvider>
    </AuthProvider>
  </Context.Provider>;
}
export function useSiteRuntime() { const value = useContext(Context); if (!value) throw new Error('SiteRuntime is missing'); return value; }
export function useOptionalSiteRuntime() { return useContext(Context); }
/** Reactive visitor preference; an explicit application route may still choose its own display language. */
export function useLocale() { return useSiteRuntime().locale; }
export function useSiteLanguage() { return useContext(Context)?.language; }
