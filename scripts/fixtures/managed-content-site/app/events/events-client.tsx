'use client';

import { useEffect, useRef, useState } from 'react';
import { ContentEntriesSDK, type HttpRequestOptions } from '@mosaic-base/client-sdk';
import type { LocaleSnapshot } from '@mosaic-base/shell';
import { createBrowserLocaleHost } from '@mosaic-base/shell/bootstrap';
import { cn, nativeLanguageName } from '@mosaic-base/site-kit';
import { Card } from '../../components/card';
import { Button } from '../../components/site-controls';
import { CURSOR, TRACKS, eventsTitle, loadEvents, pageHref, text, type EventsView } from './events-content';

const PREVIEW_PATH = '/api/managed-content-preview';
const browserEntries = new ContentEntriesSDK({
  async get<T>(path: string, options?: HttpRequestOptions): Promise<T> {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(options?.params ?? {})) query.set(key, String(value));
    const response = await fetch(`${PREVIEW_PATH}${path}${query.size ? `?${query}` : ''}`, {
      headers: { Accept: 'application/json' },
      cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    // A 404 here means the relay itself is not available, not a valid missing entry.
    if (!response.ok) {
      throw Object.assign(new Error('Public content preview read failed'), { status: response.status === 404 ? 503 : response.status });
    }
    return response.json();
  },
});

const SITE_PATH = /^\/[^/\\\s][^\s\\]*$/;

/** 报名链接只放行 HTTPS 地址和站内路径；其它取值按“没有链接”处理。 */
function registrationHref(value: unknown): { href: string; external: boolean } | null {
  const raw = text(value);
  if (SITE_PATH.test(raw)) return { href: raw, external: false };
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? { href: url.href, external: true } : null;
  } catch {
    return null;
  }
}

function FilterLink({ href, active, children }: { href: string; active: boolean; children: React.ReactNode }) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'inline-flex h-9 items-center rounded-md border px-3 text-sm font-medium transition-colors',
        active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted',
      )}
    >
      {children}
    </a>
  );
}

/**
 * 服务端对每个本地化字段都报告实际取值语言（fieldLocales）。取值语言与请求语言不同才是回退：
 * 页面标出取值语言，不把回退译文当成请求语言的译文；相同的语言不标注。
 */
function Localized({ value, actual, note }: { value: unknown; actual: string | undefined; note: string }) {
  const content = text(value);
  if (!content) return null;
  return (
    <>
      <span lang={actual || undefined}>{content}</span>
      {actual && <span className="ml-1.5 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{note}</span>}
    </>
  );
}

export function EventsClient({ initial, initialCursor, preference }: {
  initial: EventsView; initialCursor?: string; preference: LocaleSnapshot;
}) {
  const [view, setView] = useState(initial);
  const [cursor, setCursor] = useState(initialCursor);
  const [changingLanguage, setChangingLanguage] = useState(false);
  const [localeUnavailable, setLocaleUnavailable] = useState(false);
  const changing = useRef(false);
  const [localeHost] = useState(() => createBrowserLocaleHost(preference, (_input, init) =>
    fetch(`${PREVIEW_PATH}/public/locale`, init),
  ));

  useEffect(() => {
    if (!changing.current) {
      setView(initial);
      setCursor(initialCursor);
    }
  }, [initial, initialCursor]);

  async function changeLocale(next: string) {
    if (changing.current || next === view.locale) return;
    changing.current = true;
    setChangingLanguage(true);
    setLocaleUnavailable(false);
    try {
      await localeHost.setLocale(next);
      const result = await loadEvents(browserEntries, localeHost.getLocale(), view.track);
      // A continuation token is tied to a language. Keep the chosen track, restart pagination.
      if (cursor) window.history.replaceState(window.history.state, '', pageHref(view.track));
      setCursor(undefined);
      setView(result);
      document.documentElement.lang = result.language;
      document.title = eventsTitle(result);
    } catch {
      setLocaleUnavailable(true);
    } finally {
      changing.current = false;
      setChangingLanguage(false);
    }
  }

  const { language, locale, track, settings, speakers } = view;
  const zh = language === 'zh-CN';
  const actualLocale = (actual: string | undefined) => (actual && actual.toLowerCase() !== locale.toLowerCase() ? actual : undefined);
  const name = settings.state === 'ready' ? text(settings.value?.data.name) : '';
  const registration = settings.state === 'ready' && settings.value?.data.registrationOpen === true
    ? registrationHref(settings.value.data.registrationUrl)
    : null;
  const list = speakers.state === 'ready' ? speakers.value : null;
  const items = list?.page?.items ?? [];
  const languageNote = (locale: string) => locale ? nativeLanguageName(locale) : '';

  return (
    <div className="mx-auto max-w-6xl space-y-10 px-4 py-8 sm:px-6 sm:py-12" aria-busy={changingLanguage}>
      {preference.supportedLocales.length > 1 && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span>{zh ? '内容语言' : 'Content language'}</span>
            <select data-testid="events-language-select" value={locale} disabled={changingLanguage}
              onChange={event => void changeLocale(event.target.value)} className="rounded-md border bg-background px-3 py-2">
              {preference.supportedLocales.map(option => (
                <option key={option} lang={option} value={option}>{nativeLanguageName(option)}</option>
              ))}
            </select>
          </label>
          {localeUnavailable && <p role="alert" className="text-sm text-muted-foreground">
            {zh ? '暂时无法切换内容语言，请重试。' : 'Could not switch the content language. Try again.'}
          </p>}
        </div>
      )}
      <section
        aria-labelledby="events-title"
        data-content-section="settings"
        data-content-state={settings.state}
        data-content-filled={settings.state === 'ready' && settings.value !== null}
      >
        <Card className="px-6 py-10 sm:px-12">
          <p className="text-sm font-medium text-muted-foreground">{zh ? '活动' : 'Events'}</p>
          <h1 id="events-title" className="mt-2 max-w-3xl break-words text-4xl font-semibold tracking-tight sm:text-5xl">
            {name || (zh ? '开发者活动' : 'Developer event')}
          </h1>
          {settings.state === 'unavailable' && (
            <p role="alert" className="mt-4 text-base text-muted-foreground">
              {zh ? '活动信息暂时无法加载，请稍后重试。' : 'Event details are unavailable right now. Please try again later.'}
            </p>
          )}
          {settings.state === 'ready' && !settings.value && (
            <p data-content-default="true" className="mt-4 text-base text-muted-foreground">
              {zh ? '活动信息即将公布。' : 'Event details will be announced soon.'}
            </p>
          )}
          {settings.state === 'ready' && settings.value && (
            <div className="mt-6 text-base text-muted-foreground">
              {registration ? (
                <Button asChild>
                  <a href={registration.href} {...(registration.external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>
                    {zh ? '前往报名' : 'Register'}
                  </a>
                </Button>
              ) : settings.value.data.registrationOpen === true ? (
                <p>{zh ? '报名已开放，入口即将公布。' : 'Registration is open. The link will be published here.'}</p>
              ) : (
                <p>{zh ? '报名暂未开放。' : 'Registration is not open yet.'}</p>
              )}
            </div>
          )}
        </Card>
      </section>

      <section
        aria-labelledby="speakers-title"
        data-content-section="speakers"
        data-content-state={speakers.state}
        data-track={track?.key ?? ''}
        data-record-keys={items.map(item => item.recordKey).join(' ')}
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 id="speakers-title" className="text-2xl font-semibold tracking-tight">{zh ? '讲师' : 'Speakers'}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{zh ? '按方向查看已公布的讲师。' : 'Browse the published speakers by track.'}</p>
          </div>
          <nav aria-label={zh ? '方向筛选' : 'Filter by track'} className="flex flex-wrap gap-2">
            <FilterLink href={pageHref(null)} active={!track}>{zh ? '全部' : 'All'}</FilterLink>
            {TRACKS.map(item => (
              <FilterLink key={item.key} href={pageHref(item)} active={track?.key === item.key}>{item.label[language]}</FilterLink>
            ))}
          </nav>
        </div>
        {speakers.state === 'unavailable' && (
          <p role="alert" className="mt-6 text-base text-muted-foreground">
            {zh ? '讲师列表暂时无法加载，请稍后重试。' : 'The speaker list is unavailable right now. Please try again later.'}
          </p>
        )}
        {list?.restarted && (
          <p role="status" className="mt-4 text-sm text-muted-foreground">
            {zh ? '列表已经变化，已回到第一页。' : 'The list has changed, so this is the first page again.'}
          </p>
        )}
        {list && !list.page && (
          <p data-content-empty="true" className="mt-6 text-base text-muted-foreground">
            {zh ? '讲师名单即将公布。' : 'The speaker list will be announced soon.'}
          </p>
        )}
        {list?.page && items.length === 0 && (
          <p data-content-empty="true" className="mt-6 text-base text-muted-foreground">
            {zh ? '这个范围还没有公布的讲师。' : 'No published speakers here yet.'}
          </p>
        )}
        {items.length > 0 && (
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {items.map(speaker => {
              const speakerTrack = TRACKS.find(item => item.key === speaker.data.track);
              return (
                <li key={speaker.recordKey} data-record-key={speaker.recordKey} className="min-w-0">
                  <Card className="gap-1 p-5">
                    <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                      {speakerTrack && <span className="rounded-md bg-muted px-2 py-0.5 text-xs font-medium">{speakerTrack.label[language]}</span>}
                      {text(speaker.data.title) && <span lang={actualLocale(speaker.fieldLocales.title)}>{text(speaker.data.title)}</span>}
                    </div>
                    <h3 className="mt-1 break-words text-lg font-semibold">
                      <Localized value={speaker.data.name} actual={actualLocale(speaker.fieldLocales.name)} note={languageNote(actualLocale(speaker.fieldLocales.name) ?? '')} />
                    </h3>
                    {text(speaker.data.bio) && (
                      <p className="break-words text-sm leading-relaxed text-muted-foreground">
                        <Localized value={speaker.data.bio} actual={actualLocale(speaker.fieldLocales.bio)} note={languageNote(actualLocale(speaker.fieldLocales.bio) ?? '')} />
                      </p>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
        {list?.page?.nextCursor && (
          <div className="mt-6 flex flex-wrap gap-3">
            <Button asChild variant="outline"><a href={pageHref(track, list.page.nextCursor)}>{zh ? '下一页' : 'Next page'}</a></Button>
          </div>
        )}
        {list?.page && CURSOR.test(cursor ?? '') && (
          <div className="mt-3">
            <Button asChild variant="ghost"><a href={pageHref(track)}>{zh ? '回到第一页' : 'Back to the first page'}</a></Button>
          </div>
        )}
      </section>
    </div>
  );
}
