'use client';

import { AuthPanel, type AuthPanelProps } from '@mosaic-base/auth-ui';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { useTheme } from '../../design-system';

const variables = {
  accentColor: 'var(--primary)',
  accentTextColor: 'var(--primary-foreground)',
  textColor: 'var(--foreground)',
  mutedColor: 'var(--muted-foreground)',
  backgroundColor: 'var(--card)',
  inputBackgroundColor: 'var(--background)',
  borderColor: 'var(--border)',
  borderRadius: '0.5rem',
};

export function SiteAuthPanel({ copy, ...props }: Omit<AuthPanelProps, 'messages' | 'appearance'> & { copy: PublicSiteCopy }) {
  const { resolvedTheme } = useTheme();
  const { fallbackLocales, ...messages } = copy;
  return <AuthPanel title={copy['site.signInTitle']} {...props}
    messages={messages} messageLocales={fallbackLocales} appearance={{ variant: 'embedded', theme: resolvedTheme, variables }} />;
}
