'use client';
import { useEffect, useRef, useState } from 'react';
import { ShellProvider, useSdk } from '@mosaic-base/shell/react';
import { createModuleLoader, officialCapability, startShell } from '@mosaic-base/shell/bootstrap';
import type { Bootstrap, Shell } from '@mosaic-base/shell/contracts';
import type { Messages } from '../contracts';

let loader: ReturnType<typeof createModuleLoader> | undefined;
export function BrowserEntry(props: { bootstrap: Bootstrap; initialMessages: Messages; initialLocale: string; namespace: string }) {
  const [attempt, retry] = useState(0), [shell, setShell] = useState<Shell>(), [error, setError] = useState<Error>();
  useEffect(() => {
    let active = true, current: Shell | undefined;
    setShell(undefined); setError(undefined);
    loader ??= createModuleLoader({ target: 'browser' });
    (async () => {
      // The document uses the SSR revision even when a failed module is retried.
      const bootstrap = props.bootstrap;
      return startShell({ bootstrap, loader: loader!, host: { apiBaseUrl: new URL('/api', location.origin).href } });
    })().then(value => {
      current = value;
      if (active) setShell(value); else void value.dispose();
    }, reason => { if (active) setError(reason); });
    return () => { active = false; void current?.dispose(); };
  }, [props.bootstrap, attempt]);
  if (error) return <div role="alert"><p>{error.message}</p><button onClick={() => retry(value => value + 1)}>Retry loading</button></div>;
  if (!shell) return <p role="status">Loading Shell…</p>;
  const capability = officialCapability(props.bootstrap, 'mosaic.i18n');
  return <><button onClick={() => retry(value => value + 1)}>Restart application</button><ShellProvider shell={shell} capabilities={[capability]} loading={<p role="status">Loading SDK…</p>}><SdkPanel {...props} capability={capability} /></ShellProvider></>;
}
function SdkPanel({ initialMessages, initialLocale, namespace, capability }: { initialMessages: Messages; initialLocale: string; namespace: string; capability: 'i18n.messages' | 'mosaic.i18n' }) {
  const sdk = useSdk(capability);
  const [locale, setLocale] = useState(initialLocale), [messages, setMessages] = useState(initialMessages), [error, setError] = useState('');
  const latest = useRef(0);
  useEffect(() => () => { latest.current++; }, []);
  async function load(next: string, clear = false) {
    const request = ++latest.current; setLocale(next); setError('');
    if (clear) sdk.clearCache();
    try { const value = await sdk.load(namespace, next); if (request === latest.current) setMessages(value); }
    catch (reason) { if (request === latest.current) setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  return <div><div className="toolbar"><button aria-pressed={locale === 'en-US'} onClick={() => void load('en-US')}>English</button><button aria-pressed={locale === 'zh-CN'} onClick={() => void load('zh-CN')}>中文</button><button onClick={() => void load(locale, true)}>Clear cache and reload</button></div>
    {error ? <p role="alert">{error}</p> : <p id="csr-message" className="message">{messages.greeting}</p>}<p id="csr-locale" className="muted">{locale}</p></div>;
}
