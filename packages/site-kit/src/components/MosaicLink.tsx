'use client';

import { createContext, useContext, useEffect, useState, type ComponentProps, type ReactNode } from 'react';
import type { NavigationSdk } from '@mosaic-base/shell';

type Load = () => Promise<Pick<NavigationSdk, 'href'>>;
const Navigation = createContext<Load | null>(null);
const MosaicNavigation = createContext<Load | null>(null);

export function NavigationProvider({ value, mosaicValue = value, children }: { value: Load | null; mosaicValue?: Load | null; children?: ReactNode }) {
  return <Navigation.Provider value={value}>
    <MosaicNavigation.Provider value={mosaicValue}>{children}</MosaicNavigation.Provider>
  </Navigation.Provider>;
}

function useResolvedHref(load: Load | null, to: string, local?: boolean) {
  const [result, setResult] = useState<{ load: Load; to: string; local?: boolean; href: string | null }>();
  useEffect(() => {
    if (!load) return;
    let active = true;
    load().then(sdk => local === undefined ? sdk.href(to) : sdk.href(to, { local })).catch(() => null).then(href => {
      if (active) setResult({ load, to, local, href });
    });
    return () => { active = false; };
  }, [load, to, local]);
  return result && result.load === load && result.to === to && result.local === local ? result.href : null;
}

export function usePortalHref(to: string, local = false) {
  return useResolvedHref(useContext(Navigation), to, local);
}

export type MosaicLinkProps = Omit<ComponentProps<'a'>, 'href'> & { to: string };
export function MosaicLink({ to, ...props }: MosaicLinkProps) {
  const href = useResolvedHref(useContext(MosaicNavigation), to);
  return href ? <a {...props} href={href} /> : null;
}
