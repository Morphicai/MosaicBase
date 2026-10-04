import type { CSSProperties } from 'react';

export interface AuthAppearance {
  theme?: 'light' | 'dark' | 'system';
  variant?: 'card' | 'embedded';
  variables?: Partial<{
    accentColor: string; textColor: string; mutedColor: string;
    backgroundColor: string; inputBackgroundColor: string; borderColor: string;
    borderRadius: string; fontFamily: string; spacing: string;
  }>;
}

export function appearanceStyle(appearance?: AuthAppearance): CSSProperties {
  return Object.fromEntries(Object.entries(appearance?.variables || {}).map(([key, value]) =>
    ['--auth-' + key.replace(/[A-Z]/g, char => '-' + char.toLowerCase()), value])) as CSSProperties;
}

export const authStyles = `
.optimus-auth {
  --auth-accent-color: #2155a5; --auth-text-color: #172033; --auth-muted-color: #516074;
  --auth-background-color: #fff; --auth-input-background-color: #fff; --auth-border-color: #cbd5e1;
  --auth-border-radius: 10px; --auth-font-family: inherit; --auth-spacing: clamp(20px, 6vw, 32px);
  --auth-error-color: #a73434;
  font-family: var(--auth-font-family);
}
.optimus-auth[data-theme="dark"] {
  --auth-accent-color: #8bb5ff; --auth-text-color: #edf1f7; --auth-muted-color: #a8b5c8;
  --auth-background-color: #151c28; --auth-input-background-color: #1d2736; --auth-border-color: #475569;
  --auth-error-color: #ffaaa1;
}
@media (prefers-color-scheme: dark) {
  .optimus-auth[data-theme="system"] {
    --auth-accent-color: #8bb5ff; --auth-text-color: #edf1f7; --auth-muted-color: #a8b5c8;
    --auth-background-color: #151c28; --auth-input-background-color: #1d2736; --auth-border-color: #475569;
    --auth-error-color: #ffaaa1;
  }
}
.optimus-auth button, .optimus-auth input, .optimus-auth select { font: inherit; }
.optimus-auth button { touch-action: manipulation; }
.optimus-auth button:disabled { cursor: default !important; opacity: .6; }
.optimus-auth button:focus-visible, .optimus-auth input:focus-visible, .optimus-auth select:focus-visible {
  outline: 2px solid var(--auth-accent-color); outline-offset: 3px;
}
.optimus-auth .auth-method-tabs {
  display: flex; width: 100%; min-width: 0; overflow-x: auto;
  border-bottom: 1px solid var(--auth-border-color); scrollbar-width: thin;
}
.optimus-auth .auth-method-tab {
  flex: 1 0 auto; position: relative; min-height: 44px; padding: 10px 14px;
  border: 0; border-bottom: 2px solid transparent; background: transparent;
  color: var(--auth-muted-color); cursor: pointer; font-size: 14px; font-weight: 500; white-space: nowrap;
}
.optimus-auth .auth-method-tab[aria-selected="true"] {
  border-bottom-color: var(--auth-accent-color); color: var(--auth-accent-color); font-weight: 650;
}
.optimus-auth .auth-method-tab:focus-visible { outline-offset: -4px; }
.optimus-auth .auth-method-content { min-width: 0; padding-top: 16px; }
.optimus-auth .auth-method-divider { display: flex; align-items: center; gap: 14px; margin: 28px 0 18px; color: var(--auth-muted-color); font-size: 12px; }
.optimus-auth .auth-method-divider::before, .optimus-auth .auth-method-divider::after { content: ''; flex: 1; border-top: 1px solid var(--auth-border-color); }
.optimus-auth .auth-social-methods { display: flex; flex-wrap: wrap; justify-content: center; gap: 12px; max-width: 252px; margin-inline: auto; }
.optimus-auth .auth-social-button {
  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 48px; width: 48px; height: 48px;
  padding: 0; border: 1px solid var(--auth-border-color); border-radius: var(--auth-border-radius);
  background: var(--auth-input-background-color); color: var(--auth-text-color); cursor: pointer;
}
.optimus-auth .auth-social-button:hover:not(:disabled) { border-color: var(--auth-accent-color); }
.optimus-auth .auth-custom-content { min-width: 0; overflow-wrap: anywhere; }
.optimus-auth .auth-custom-content input, .optimus-auth .auth-custom-content select { max-width: 100%; box-sizing: border-box; }
`;
