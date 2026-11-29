import type { CSSProperties } from 'react';

export interface AuthAppearance {
  theme?: 'light' | 'dark' | 'system';
  variant?: 'card' | 'embedded';
  variables?: Partial<{
    accentColor: string; accentTextColor: string; textColor: string; mutedColor: string; errorColor: string;
    backgroundColor: string; inputBackgroundColor: string; borderColor: string;
    borderRadius: string; fontFamily: string; spacing: string;
  }>;
}

export function appearanceStyle(appearance?: AuthAppearance): CSSProperties {
  return Object.fromEntries(Object.entries(appearance?.variables || {}).map(([key, value]) =>
    ['--auth-' + key.replace(/[A-Z]/g, char => '-' + char.toLowerCase()), value])) as CSSProperties;
}

export const authStyles = `
.mosaic-auth {
  --auth-accent-color: #2155a5; --auth-text-color: #172033; --auth-muted-color: #516074;
  --auth-background-color: #fff; --auth-input-background-color: #fff; --auth-border-color: #cbd5e1;
  --auth-border-radius: 10px; --auth-font-family: inherit; --auth-spacing: clamp(20px, 6vw, 32px);
  --auth-error-color: #a73434;
  font-family: var(--auth-font-family);
}
.mosaic-auth[data-theme="dark"] {
  --auth-accent-color: #8bb5ff; --auth-text-color: #edf1f7; --auth-muted-color: #a8b5c8;
  --auth-background-color: #151c28; --auth-input-background-color: #1d2736; --auth-border-color: #475569;
  --auth-error-color: #ffaaa1;
}
@media (prefers-color-scheme: dark) {
  .mosaic-auth[data-theme="system"] {
    --auth-accent-color: #8bb5ff; --auth-text-color: #edf1f7; --auth-muted-color: #a8b5c8;
    --auth-background-color: #151c28; --auth-input-background-color: #1d2736; --auth-border-color: #475569;
    --auth-error-color: #ffaaa1;
  }
}
.mosaic-auth button, .mosaic-auth input, .mosaic-auth select { font: inherit; }
.mosaic-auth button { touch-action: manipulation; }
.mosaic-auth .auth-heading { margin: 0 0 1.15rem; font-size: clamp(1.65rem, 5vw, 2.25rem); font-weight: 650; letter-spacing: -.035em; line-height: 1.15; }
.mosaic-auth .auth-intro { margin: -.5rem 0 1rem; color: var(--auth-muted-color); font-size: .875rem; }
.mosaic-auth button:disabled { cursor: default !important; opacity: .6; }
.mosaic-auth button:focus-visible, .mosaic-auth input:focus-visible, .mosaic-auth select:focus-visible {
  outline: 2px solid var(--auth-accent-color); outline-offset: 3px;
}
.mosaic-auth .auth-method-tabs {
  display: flex; width: 100%; min-width: 0; overflow-x: auto;
  border-bottom: 1px solid var(--auth-border-color); scrollbar-width: thin;
}
.mosaic-auth .auth-method-tab {
  flex: 1 0 auto; position: relative; min-height: 44px; padding: 10px 14px;
  border: 0; border-bottom: 2px solid transparent; background: transparent;
  color: var(--auth-muted-color); cursor: pointer; font-size: 14px; font-weight: 500; white-space: nowrap;
}
.mosaic-auth .auth-method-tab[aria-selected="true"] {
  border-bottom-color: var(--auth-accent-color); color: var(--auth-accent-color); font-weight: 650;
}
.mosaic-auth .auth-method-tab:focus-visible { outline-offset: -4px; }
.mosaic-auth .auth-method-content { min-width: 0; padding-top: 16px; }
.mosaic-auth .auth-method-divider { display: flex; align-items: center; gap: 14px; margin: 28px 0 18px; color: var(--auth-muted-color); font-size: 12px; }
.mosaic-auth .auth-method-divider::before, .mosaic-auth .auth-method-divider::after { content: ''; flex: 1; border-top: 1px solid var(--auth-border-color); }
.mosaic-auth .auth-social-methods { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; max-width: 252px; margin-inline: auto; }
.mosaic-auth .auth-social-button {
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 48px; width: 48px; height: 48px;
  padding: 0; border: 1px solid var(--auth-border-color); border-radius: var(--auth-border-radius);
  background: var(--auth-input-background-color); color: var(--auth-text-color); cursor: pointer;
}
.mosaic-auth .auth-social-button:hover:not(:disabled) { border-color: var(--auth-accent-color); }
.mosaic-auth .auth-custom-content { min-width: 0; overflow-wrap: anywhere; }
.mosaic-auth .auth-custom-content input, .mosaic-auth .auth-custom-content select { max-width: 100%; box-sizing: border-box; }
`;
