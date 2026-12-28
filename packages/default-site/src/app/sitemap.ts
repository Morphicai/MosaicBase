import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { fetchZoneEntryPaths, getSite, readPortalMount } from '@mosaic-base/site-kit/server';

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const mount = readPortalMount(await headers());
  const [site, paths] = await Promise.all([getSite(), fetchZoneEntryPaths(mount?.origin)]);
  const origin = mount?.origin ?? site.publicUrl.replace(/\/+$/, '');
  return ['/', ...paths.filter((path) => path !== '/')].map((path) => ({ url: origin + path }));
}
