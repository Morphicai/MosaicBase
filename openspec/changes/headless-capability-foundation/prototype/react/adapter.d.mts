import type { ReactElement, ReactNode } from 'react';

export interface ScopedStorage {
  get(key: string): unknown;
  set(key: string, value: unknown, ttlMs?: number): void;
  clear(): void;
  forUser(): ScopedStorage;
}
export interface SdkRegistry {
  'i18n.messages': { load(locale: string): Promise<{ locale: string; text: string; provider: string }> };
  'platform.http': { get(path: string): Promise<unknown> };
  'platform.storage': { scope(namespace: string): ScopedStorage; clearUser(): void };
  'auth.identity': { getUser(): { id: string } | null; dispose(): void };
  'business.user-preferences': { get(): unknown; set(value: unknown): void };
}
export interface Shell {
  appId: string;
  getSdk<K extends keyof SdkRegistry>(capability: K): Promise<SdkRegistry[K]>;
  dispose(): Promise<void>;
}
export function useSdk<K extends keyof SdkRegistry>(capability: K): SdkRegistry[K];
export function ShellProvider(props: {
  shell: Shell;
  capabilities: readonly (keyof SdkRegistry)[];
  children?: ReactNode;
  loading?: ReactNode;
  renderError?: (error: Error, retry: () => void) => ReactNode;
}): ReactElement;
