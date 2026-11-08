import type { MetadataRoute } from 'next';
import { BRAND_NAME, BRAND_COMPACT_NAME, BRAND_MARK } from '@mosaic-base/brand';
import { getChromeSite } from '@mosaic-base/site-kit/server';

export const dynamic = 'force-dynamic';

export default async function manifest(): Promise<MetadataRoute.Manifest> {
  const site = await getChromeSite();
  return {
    name: site?.name || BRAND_NAME,
    short_name: site?.name || BRAND_COMPACT_NAME,
    description: site?.description,
    start_url: site ? `/${site.language}` : '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: BRAND_MARK.primary,
    icons: site?.logoUrl
      ? [{ src: site.logoUrl, sizes: 'any' }]
      : [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
  };
}
