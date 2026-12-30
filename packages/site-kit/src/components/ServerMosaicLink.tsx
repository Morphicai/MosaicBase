import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { createPublicNavigation } from '@mosaic-base/shell/navigation';
import { apiBaseUrl } from '../platform/server';
import { readPortalMount } from '../lib/portal-mount';
import type { MosaicLinkProps } from './MosaicLink';

export const getNavigation = cache(async (primaryRoot?: string) => {
  const mount = readPortalMount(await headers());
  return createPublicNavigation(apiBaseUrl(), mount ?? (primaryRoot ? { primaryRoot } : undefined));
});

export async function MosaicLink({ to, local, primaryRoot, ...props }: MosaicLinkProps & { primaryRoot?: string }) {
  const href = await getNavigation(primaryRoot).then(sdk => sdk.href(to, { local })).catch(() => null);
  return href ? <a {...props} href={href} /> : null;
}
