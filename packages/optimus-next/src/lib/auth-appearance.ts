'use client';
import { useTheme } from '@optimus/design-system';
import type { AuthAppearance } from '@optimus/auth-ui';

const variables: AuthAppearance['variables'] = {
  accentColor:'var(--primary)',textColor:'var(--foreground)',mutedColor:'var(--muted-foreground)',
  backgroundColor:'var(--card)',inputBackgroundColor:'var(--card)',borderColor:'var(--input)',
  fontFamily:'var(--morphix-font-sans)',borderRadius:'var(--radius)',
};
/** Host appearance only; authentication steps remain supplier-owned. */
export function usePortalAuthAppearance(): AuthAppearance {
  const {resolvedTheme}=useTheme();
  return {theme:resolvedTheme==='dark'?'dark':'light',variables};
}
