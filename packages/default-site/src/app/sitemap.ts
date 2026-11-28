import type { MetadataRoute } from 'next';
import { fetchZoneEntryPaths, getSite } from '@mosaic-base/site-kit/server';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [site, paths] = await Promise.all([getSite(), fetchZoneEntryPaths()]);
  const origin = site.publicUrl.replace(/\/+$/, '');
  return ['/', ...paths.filter((path) => path !== '/')].map((path) => ({ url: origin + path }));
}
