"use client";
import { useEffect, useRef, useState } from 'react';
import { useSiteRuntime } from '@mosaic-base/site-kit/browser';
import { Button } from '@mosaic-base/site-kit/ui';
import { uiText } from '@mosaic-base/site-kit';

/** This client sends its own anonymous request; the server example supplies no messages. */
export function I18nClientDemo({ initialLocale }: { initialLocale: 'zh-CN' | 'en-US' }) {
  const [locale, setLocale] = useState(initialLocale);
  const [revision, setRevision] = useState(0);
  const refreshLocale = useRef<string | null>(null);
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'fallback'; value: string }>({ status: 'loading', value: '' });
  const { getSdk, epoch } = useSiteRuntime();
  const zh = initialLocale === 'zh-CN';
  useEffect(() => setLocale(initialLocale), [initialLocale]);
  useEffect(() => {
    let active = true;
    setState({ status: 'loading', value: '' });
    getSdk('i18n.messages').then(async reader => {
      if (!active) return null;
      const refresh = refreshLocale.current === locale;
      if (refresh) refreshLocale.current = null;
      return refresh ? reader.refresh('portal', locale) : reader.load('portal', locale);
    }).then(messages => {
      if (!active || !messages) return;
      const value = messages['blog.searchPlaceholder']?.trim();
      setState({ status: value ? 'ready' : 'fallback', value: value || uiText(locale).searchPlaceholder });
    }).catch(() => { if (active) setState({ status: 'fallback', value: uiText(locale).searchPlaceholder }); });
    return () => { active = false; };
  }, [getSdk, epoch, locale, revision]);
  function refresh() { refreshLocale.current = locale; setRevision(value => value + 1); }
  return <section className="space-y-3" aria-label={zh ? '浏览器 SDK 演示' : 'Browser SDK demo'}>
    <div className="flex flex-wrap gap-2" role="group" aria-label={zh ? '演示语言' : 'Demo language'}>
      <Button variant="outline" size="sm" aria-pressed={locale === 'zh-CN'} onClick={() => setLocale('zh-CN')}>中文</Button>
      <Button variant="outline" size="sm" aria-pressed={locale === 'en-US'} onClick={() => setLocale('en-US')}>English</Button>
      <Button variant="outline" size="sm" disabled={state.status === 'loading'} onClick={refresh}>{zh ? '刷新当前语言' : 'Refresh current language'}</Button>
    </div>
    <p className="text-sm text-muted-foreground">{locale} · {state.status === 'loading' ? (zh ? '正在读取公开词条…' : 'Loading public translations…') : state.status === 'ready' ? (zh ? '已通过浏览器 SDK 读取' : 'Loaded by the browser SDK') : (zh ? '当前使用应用内置文案' : 'Using built-in application copy')}</p>
    <p data-testid="sdk-i18n-client-value" data-state={state.status} data-locale={locale} aria-live="polite" className="rounded-lg border p-4">{state.status === 'loading' ? (zh ? '加载中…' : 'Loading…') : state.value}</p>
    {state.status === 'fallback' && <Button variant="outline" size="sm" onClick={refresh}>{zh ? '重试' : 'Retry'}</Button>}
  </section>;
}
