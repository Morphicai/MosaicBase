import 'server-only';
import type { Article } from '@mosaic-base/client-sdk';
import type { NavItem } from '@mosaic-base/site-kit';

type LatestArticle = Pick<Article, 'id' | 'title' | 'language' | 'publishedAt' | 'coverImage' | 'coverImages' | 'category'>
  & { href: string };

const contentProjection = 'application/vnd.mosaic.content-blog+json';

export async function readHomePublications(entries: readonly NavItem[], locale: string) {
  const portal = process.env.MOSAIC_PORTAL_BASE_URL;
  const sources = entries.filter(({ publication }) => publication && publication !== 'article');
  if (!portal || !sources.length) return { items: [], unavailable: false, href: undefined };

  async function readSection(entry: NavItem) {
    const response = await fetch(new URL(entry.href + '?sort=published', portal), {
      headers: { Accept: contentProjection, 'Accept-Language': locale },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(1800),
    });
    if (response.status === 404) return [];
    if (!response.ok || !response.headers.get('content-type')?.startsWith(contentProjection)) {
      throw new Error('Publication listing unavailable');
    }
    const view: { detailPrefix: string; data?: { kind: string; items?: Article[] } } = await response.json();
    if (view.detailPrefix !== entry.href || view.data?.kind !== 'list' || !Array.isArray(view.data.items)) {
      throw new Error('Invalid publication listing');
    }
    return view.data.items
      .filter(item => item.language === locale && /^\d+$/.test(item.id))
      .map((item): LatestArticle => ({ ...item, href: entry.href + '/' + item.id }));
  }

  const results = await Promise.allSettled(sources.map(readSection));
  const byId = new Map<string, LatestArticle>();
  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    for (const item of result.value) {
      if (!byId.has(item.id)) byId.set(item.id, item);
    }
  }
  const items = [...byId.values()].sort((a, b) => (b.publishedAt ?? '').localeCompare(a.publishedAt ?? '')).slice(0, 3);
  const directory = entries.find(entry => entry.publication === 'article');
  return { items, unavailable: results.some(result => result.status === 'rejected'), href: directory?.href || items[0]?.href.split('/').slice(0, -1).join('/') };
}
