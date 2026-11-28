import type { Metadata } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { managedContentPreview } from '../../lib/managed-content-preview';
import { getSitePresentation } from '../../lib/request-locale';
import { CURSOR, TRACKS, eventsTitle, loadEvents } from './events-content';
import { EventsClient } from './events-client';

export const dynamic = 'force-dynamic';
type EventsPageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
function selection(query: Awaited<EventsPageProps['searchParams']>) {
  const cursor = first(query.cursor);
  return [first(query.track), cursor && CURSOR.test(cursor) ? cursor : undefined] as const;
}

/** Metadata and page rendering share the same validated inputs/read. */
const readEvents = cache(async (trackKey: string | undefined, cursor: string | undefined) => {
  const preview = managedContentPreview();
  if (!preview) notFound();
  const { preference, site } = await getSitePresentation();
  const locale = preference.supportedLocales.includes(preference.locale) ? preference.locale : site?.language ?? preference.fallbackLocale;
  const track = TRACKS.find(item => item.key === trackKey) ?? null;
  const view = await loadEvents(preview, locale, track, cursor);
  return { preference, view };
});

export async function generateMetadata({ searchParams }: EventsPageProps): Promise<Metadata> {
  const { view } = await readEvents(...selection(await searchParams));
  return { title: eventsTitle(view), alternates: { canonical: '/events' } };
}

export default async function EventsPage({ searchParams }: EventsPageProps) {
  const [track, cursor] = selection(await searchParams);
  const { view, preference } = await readEvents(track, cursor);
  return <EventsClient initial={view} initialCursor={cursor} preference={preference} />;
}
