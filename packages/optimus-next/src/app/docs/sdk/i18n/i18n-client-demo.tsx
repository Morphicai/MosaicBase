"use client";
import { useEffect, useMemo, useState } from 'react';
import { BaseHttpService, I18nSDK } from '@optimus/client-sdk';
import Button from '@/components/Button';
import { uiText } from '@/lib/ui-text';

/** This client sends its own anonymous request; the server example supplies no messages. */
export function I18nClientDemo({ initialLocale }: { initialLocale: 'zh-CN' | 'en-US' }) {
  const [locale, setLocale] = useState(initialLocale);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'fallback'; value: string }>({ status: 'loading', value: '' });
  const reader = useMemo(() => new I18nSDK(new BaseHttpService({ baseURL: '/api', timeout: 5000, withCredentials: false })), []);
  const zh = initialLocale === 'zh-CN';
  useEffect(() => setLocale(initialLocale), [initialLocale]);
  useEffect(() => {
    let active = true;
    setState({ status: 'loading', value: '' });
    reader.load('portal', locale).then(messages => {
      if (!active) return;
      const value = messages['blog.searchPlaceholder']?.trim();
      setState({ status: value ? 'ready' : 'fallback', value: value || uiText(locale).searchPlaceholder });
    }).catch(() => { if (active) setState({ status: 'fallback', value: uiText(locale).searchPlaceholder }); });
    return () => { active = false; };
  }, [reader, locale, revision]);
  function refresh() { reader.clearCache(); setRevision(value => value + 1); }
  return <section className="space-y-3" aria-label={zh ? '浏览器 SDK 演示' : 'Browser SDK demo'}>
    <h2 className="text-xl font-semibold">{zh ? '客户端渲染（CSR）' : 'Client rendering (CSR)'}</h2>
    <div className="flex flex-wrap gap-2" role="group" aria-label={zh ? '演示语言' : 'Demo language'}>
      <Button variant="outline" size="sm" aria-pressed={locale === 'zh-CN'} onClick={() => setLocale('zh-CN')}>中文</Button>
      <Button variant="outline" size="sm" aria-pressed={locale === 'en-US'} onClick={() => setLocale('en-US')}>English</Button>
      <Button variant="outline" size="sm" disabled={state.status === 'loading'} onClick={refresh}>{zh ? '清除缓存并重新加载' : 'Clear cache and reload'}</Button>
    </div>
    <p className="text-sm text-muted-foreground">{locale} · {state.status === 'loading' ? (zh ? '正在读取公开词条…' : 'Loading public translations…') : state.status === 'ready' ? (zh ? '已通过浏览器 SDK 读取' : 'Loaded by the browser SDK') : (zh ? '当前使用应用内置文案' : 'Using built-in application copy')}</p>
    <p data-testid="sdk-i18n-client-value" data-state={state.status} data-locale={locale} aria-live="polite" className="rounded-lg border p-4">{state.status === 'loading' ? (zh ? '加载中…' : 'Loading…') : state.value}</p>
    {state.status === 'fallback' && <Button variant="outline" size="sm" onClick={refresh}>{zh ? '重试' : 'Retry'}</Button>}
  </section>;
}
