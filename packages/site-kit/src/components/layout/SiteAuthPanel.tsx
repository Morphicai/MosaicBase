'use client';

import type { ReactNode } from 'react';
import { AuthPanel, type AuthPanelProps } from '@mosaic-base/auth-ui';
import type { PublicSiteCopy } from '@mosaic-base/site-contract';
import { useTheme } from '../../design-system/ThemeProvider';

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

export function SiteAuthPanel({ copy, embedded = false, footer, initialMode = 'login', ...props }:
  Omit<AuthPanelProps, 'messages' | 'appearance'> & { copy: PublicSiteCopy; embedded?: boolean; footer?: ReactNode }) {
  const { resolvedTheme } = useTheme();
  const { fallbackLocales, ...messages } = copy;
  const panel = <AuthPanel title={copy[initialMode === 'register' ? 'auth.register' : 'site.signInTitle']}
    initialMode={initialMode} {...props} messages={messages} messageLocales={fallbackLocales}
    appearance={{ variant: 'embedded', theme: resolvedTheme, variables }} />;
  return embedded ? panel : <div className="site-auth-surface">
    {panel}
    {footer && <div className="site-auth-footer">{footer}</div>}
  </div>;
}
