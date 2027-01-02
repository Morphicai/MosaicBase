import type { ProviderLoginComponent } from '@mosaic-base/auth-ui';

// Only the opt-in Webpack build substitutes the checksum-pinned Web artifact.
export const createMosaicLoginProvider: ((options: {
  authPageUrl: string; trustedOrigin: string; title: string;
}) => ProviderLoginComponent) | undefined = undefined;
