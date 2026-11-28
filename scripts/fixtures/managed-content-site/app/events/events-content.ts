import type { ContentEntriesPage, ContentEntriesSDK, ContentEntry } from '@mosaic-base/client-sdk';

export const SETTINGS_MODEL = 'activity-settings';
export const SPEAKERS_MODEL = 'speakers';
export const CURSOR = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const PAGE_SIZE = 5;

export type Language = 'zh-CN' | 'en-US';
export type Track = { key: string; label: Record<Language, string> };
// Direction labels are presentation text; public entries only expose their option keys.
export const TRACKS: Track[] = [
  { key: 'a', label: { 'zh-CN': '前端', 'en-US': 'Frontend' } },
  { key: 'b', label: { 'zh-CN': '后端', 'en-US': 'Backend' } },
  { key: 'c', label: { 'zh-CN': '数据', 'en-US': 'Data' } },
];

type Ready<T> = { state: 'ready'; value: T };
type Failed = { state: 'unavailable' };
type Section<T> = Ready<T> | Failed;
type SpeakerList = { page: ContentEntriesPage | null; restarted: boolean };
export type EventsView = {
  language: Language;
  locale: string;
  track: Track | null;
  settings: Section<ContentEntry | null>;
  speakers: Section<SpeakerList>;
};

const FAILED: Failed = { state: 'unavailable' };
const ready = <T,>(value: T): Ready<T> => ({ state: 'ready', value });
export const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
export const pageHref = (track: Track | null, cursor?: string) => {
  const query = new URLSearchParams({ ...(track ? { track: track.key } : {}), ...(cursor ? { cursor } : {}) });
  return query.size ? `/events?${query}` : '/events';
};

export function eventsTitle({ settings, language }: EventsView): string {
  return (settings.state === 'ready' && text(settings.value?.data.name)) || (language === 'zh-CN' ? '活动' : 'Events');
}

type EntriesReader = Pick<ContentEntriesSDK, 'getSingleton' | 'list'>;

async function readSpeakers(entries: EntriesReader, locale: string, track: Track | null, cursor: string | undefined): Promise<Section<SpeakerList>> {
  const list = (next?: string) => entries.list({
    scope: 'app:events',
    model: SPEAKERS_MODEL,
    locale,
    limit: PAGE_SIZE,
    ...(track ? { filter: { track: track.key } } : {}),
    ...(next ? { cursor: next } : {}),
  });
  try {
    return ready({ page: await list(cursor), restarted: false });
  } catch (error) {
    // A cursor is tied to its query. After the model/filter changes, return to the first page.
    if (!cursor || (error as { status?: number } | null)?.status !== 400) return FAILED;
    try {
      return ready({ page: await list(), restarted: true });
    } catch {
      return FAILED;
    }
  }
}

/** Node SSR and the hydrated page use the same SDK queries and result states. */
export async function loadEvents(entries: EntriesReader, locale: string, track: Track | null, cursor?: string): Promise<EventsView> {
  const language: Language = locale.startsWith('zh') ? 'zh-CN' : 'en-US';
  const [settings, speakers] = await Promise.all([
    entries.getSingleton({ model: SETTINGS_MODEL, locale }).then(value => ready(value), () => FAILED),
    readSpeakers(entries, locale, track, cursor),
  ]);
  return { language, locale, track, settings, speakers };
}
