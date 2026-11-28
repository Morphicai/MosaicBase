import 'server-only';
import { createMosaicClient } from '@mosaic-base/client-sdk';
import { apiBaseUrl } from '@mosaic-base/site-kit/server';

/** The isolated SQLite Core has no MF registry. Read public content only in
 * this explicit loopback preview; deployed sites keep using the Shell host. */
export function homeCopyPreviewApi(): string | undefined {
  if (process.env.NODE_ENV !== 'development' || process.env.MOSAIC_SITE_PAYLOAD_PILOT !== '1') return undefined;
  const base = new URL(apiBaseUrl());
  if (base.protocol !== 'http:' || base.hostname !== '127.0.0.1' || base.pathname !== '/api' ||
      base.username || base.password || base.search || base.hash) {
    throw new Error('The SQLite site preview needs a loopback Core API URL');
  }
  return base.href;
}

export function homeCopyPreviewClient(api: string) {
  return createMosaicClient({ apiBaseUrl: api, appId: 'mosaic-default-site', timeout: 4000 });
}
