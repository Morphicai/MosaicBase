import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { createPublicNavigation, createPublicNavigationV2 } from '@mosaic-base/shell/navigation';
import { apiBaseUrl } from '../platform/server';
import { readMosaicPageMount, readPortalMount } from '../lib/portal-mount';
import type { MosaicLinkProps } from './MosaicLink';

export const getNavigation = cache(async (primaryRoot?: string) => {
  const mount = readPortalMount(await headers());
  return createPublicNavigation(apiBaseUrl(), mount ?? (primaryRoot ? { primaryRoot } : undefined));
});

export const getNavigationV2 = cache(async () =>
  createPublicNavigationV2(apiBaseUrl(), readMosaicPageMount(await headers())),
);

export async function MosaicLink({ to, ...props }: MosaicLinkProps) {
  const href = await getNavigationV2().then(sdk => sdk.href(to)).catch(() => null);
  return href ? <a {...props} href={href} /> : null;
}
