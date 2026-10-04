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
.optimus-auth .auth-method-button:hover:not(:disabled) { border-color: var(--auth-accent-color) !important; }
.optimus-auth .auth-method-button[aria-pressed="true"] { border-color: var(--auth-accent-color) !important; }
.optimus-auth .auth-custom-content { min-width: 0; overflow-wrap: anywhere; }
.optimus-auth .auth-custom-content input, .optimus-auth .auth-custom-content select { max-width: 100%; box-sizing: border-box; }
`;
