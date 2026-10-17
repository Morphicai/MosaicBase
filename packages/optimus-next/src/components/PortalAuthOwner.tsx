'use client';
import { useEffect, useState } from 'react';
import { createBrowserAuthClient } from '@mosaic-base/auth-sdk';
import type { AuthClient } from '@mosaic-base/auth-sdk';
import { AuthProvider } from '@mosaic-base/auth-ui';
import type { AuthProviderProps } from '@mosaic-base/auth-ui';

/** Current site's explicit owner; replaced when this site moves to Shell in P4. */
export function PortalAuthOwner(props: Omit<AuthProviderProps, 'client'>) {
  const [client, setClient] = useState<AuthClient | null>(null);
  useEffect(() => {
    const instance = createBrowserAuthClient({ apiBaseUrl: '/api', realmKey: props.realmKey,
      initialState: props.initialState, initialConfig: props.initialConfig });
    setClient(instance);
    return () => instance.dispose();
  }, [props.realmKey]);
  return <AuthProvider {...props} client={client} />;
}
