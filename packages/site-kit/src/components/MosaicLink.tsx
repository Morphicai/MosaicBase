'use client';

import { createContext, useContext, useEffect, useState, type ComponentProps } from 'react';
import type { NavigationSdk } from '@mosaic-base/shell';

type Load = () => Promise<NavigationSdk>;
const Navigation = createContext<Load | null>(null);
export const NavigationProvider = Navigation.Provider;

export function usePortalHref(to: string, local = false) {
  const load = useContext(Navigation);
  const [result, setResult] = useState<{ load: Load; to: string; local: boolean; href: string | null }>();
  useEffect(() => {
    if (!load) return;
    let active = true;
    load().then(sdk => sdk.href(to, { local })).catch(() => null).then(href => {
      if (active) setResult({ load, to, local, href });
    });
    return () => { active = false; };
  }, [load, to, local]);
  return result && result.load === load && result.to === to && result.local === local ? result.href : null;
}

export type MosaicLinkProps = Omit<ComponentProps<'a'>, 'href'> & { to: string; local?: boolean };
export function MosaicLink({ to, local, ...props }: MosaicLinkProps) {
  const href = usePortalHref(to, local);
  return href ? <a {...props} href={href} /> : null;
}
