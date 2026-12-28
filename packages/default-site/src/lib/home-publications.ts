import 'server-only';
import { get as httpGet } from 'node:http';
import { get as httpsGet } from 'node:https';
import type { Article } from '@mosaic-base/client-sdk';
import type { NavItem } from '@mosaic-base/site-kit';

type LatestArticle = Pick<Article, 'id' | 'title' | 'language' | 'publishedAt' | 'coverImage' | 'coverImages' | 'category'>
  & { href: string };

const contentProjection = 'application/vnd.mosaic.content-blog+json';

function readPublication(url: URL, locale: string, host: URL | null): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const get = url.protocol === 'https:' ? httpsGet : httpGet;
    const request = get(url, {
      signal: AbortSignal.timeout(1800),
      headers: {
        Accept: contentProjection, 'Accept-Language': locale,
        ...(host ? { Host: host.host, 'X-Forwarded-Proto': host.protocol.slice(0, -1) } : {}),
      },
    }, response => {
      if (response.statusCode === 404) {
        response.resume();
        resolve(null);
        return;
      }
      if (response.statusCode !== 200 || !response.headers['content-type']?.startsWith(contentProjection)) {
        response.resume();
        reject(new Error('Publication listing unavailable'));
        return;
      }
      response.setEncoding('utf8');
      let body = '';
      response.on('data', data => { body += data; });
      response.once('error', reject);
      response.once('end', () => {
        try { resolve(JSON.parse(body)); }
        catch (error) { reject(error); }
      });
    });
    request.once('error', reject);
  });
}

export async function readHomePublications(entries: readonly NavItem[], locale: string, origin?: string) {
  const portal = process.env.MOSAIC_PORTAL_BASE_URL;
  const host = origin ? new URL(origin) : null;
  const sources = entries.filter(({ publication }) => publication && publication !== 'article');
  if (!portal || !sources.length) return { items: [], unavailable: false, href: undefined };

  async function readSection(entry: NavItem) {
    // Always connect to our Portal, even when the link is an absolute published URL.
    const target = new URL(entry.href, host ?? portal!);
    const path = target.pathname;
    const endpoint = new URL(portal!);
    endpoint.pathname = path;
    endpoint.search = '?sort=published';
    const view = await readPublication(endpoint, locale, entry.href.startsWith('/') ? host : target) as
      { detailPrefix: string; data?: { kind: string; items?: Article[] } } | null;
    if (!view) return [];
    if (view.detailPrefix !== (path === '/' ? '' : path) || view.data?.kind !== 'list' || !Array.isArray(view.data.items)) {
      throw new Error('Invalid publication listing');
    }
    return view.data.items
      .filter(item => item.language === locale && /^\d+$/.test(item.id))
      .map((item): LatestArticle => ({ ...item, href: (entry.href.startsWith('/') ? '' : target.origin) + view.detailPrefix + '/' + item.id }));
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
