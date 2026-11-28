import { canonicalLanguageTag } from '@mosaic-base/site-contract';
import type { BrowserLocale, LocaleSnapshot } from './contracts';

const API_PATH = '/api/public/locale';

export function fallbackLocale(): LocaleSnapshot {
  return { locale: 'en-US', fallbackLocale: 'en-US', supportedLocales: [], source: 'fallback' };
}

async function readResponse(response: Response): Promise<LocaleSnapshot> {
  if (!response.ok) throw new Error(`Locale service HTTP ${response.status}`);
  const body = await response.json();
  const data = body?.data as Partial<LocaleSnapshot> | undefined;
  if (body?.code !== 200 || !data || typeof data.locale !== 'string' || canonicalLanguageTag(data.locale) !== data.locale ||
    data.fallbackLocale !== 'en-US' || !Array.isArray(data.supportedLocales) ||
    !data.supportedLocales.every(locale => typeof locale === 'string' && canonicalLanguageTag(locale) === locale) ||
    !['preference', 'browser', 'fallback'].includes(data.source || '') ||
    (data.source === 'fallback' ? data.locale !== 'en-US' : !data.supportedLocales.includes(data.locale))) {
    throw new Error('Invalid locale snapshot');
  }
  return { locale: data.locale, supportedLocales: [...data.supportedLocales], source: data.source!, fallbackLocale: data.fallbackLocale };
}

/** SSR forwards only the display preference, never other user cookies or credentials. */
export async function readRequestLocale({ apiBaseUrl, headers, request = fetch }: {
  apiBaseUrl: string; headers: Pick<Headers, 'get'>; request?: typeof fetch;
}): Promise<LocaleSnapshot> {
  const forwarded = new Headers();
  const preferred = (headers.get('cookie') || '').split(';').map(part => part.trim())
    .filter(part => part.startsWith('mosaic_locale='));
  const tag = preferred.length === 1 ? canonicalLanguageTag(preferred[0].slice('mosaic_locale='.length)) : undefined;
  if (tag) forwarded.set('cookie', `mosaic_locale=${tag}`);
  const language = headers.get('accept-language');
  if (language) forwarded.set('accept-language', language);
  try {
    return await readResponse(await request(apiBaseUrl.replace(/\/$/, '') + '/public/locale', {
      headers: forwarded, cache: 'no-store', credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(5000),
    }));
  } catch {
    return fallbackLocale();
  }
}

export interface BrowserLocaleHost extends BrowserLocale {
  initialize(): Promise<void>;
}

/** One instance per document host, shared by its Shells and independent of Auth disposal. */
export function createBrowserLocaleHost(initial?: LocaleSnapshot, request: typeof fetch = fetch): BrowserLocaleHost {
  let snapshot = initial ?? fallbackLocale();
  let ready = Boolean(initial);
  let reading: Promise<void> | undefined;
  let writes = Promise.resolve();
  const listeners = new Set<(locale: string) => void>();
  const call = async (method: 'GET' | 'PUT', locale?: string) => readResponse(await request(API_PATH, {
    method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    ...(method === 'PUT' ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locale }) } : {}),
  }));
  const publish = (next: LocaleSnapshot) => {
    const previous = snapshot.locale;
    snapshot = next;
    if (previous === next.locale) return;
    for (const listener of [...listeners]) {
      try { listener(next.locale); } catch { console.error('Locale subscriber failed'); }
    }
  };
  return {
    async initialize() {
      if (ready) return;
      reading ??= call('GET').then(next => { ready = true; publish(next); }).catch(() => {
        // Keep the usable English baseline and allow a subsequent initialization to retry.
      }).finally(() => { reading = undefined; });
      await reading;
    },
    getLocale: () => snapshot.locale,
    getSupportedLocales: () => [...snapshot.supportedLocales],
    setLocale(locale) {
      const saved = writes.then(async () => {
        await reading;
        const next = await call('PUT', locale);
        if (next.source !== 'preference' || next.locale !== canonicalLanguageTag(locale)) {
          throw new Error('Locale save returned an unexpected preference');
        }
        ready = true;
        publish(next);
      });
      writes = saved.catch(() => {});
      return saved;
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}
