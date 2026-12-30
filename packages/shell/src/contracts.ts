import type { OfficialMfGeneration } from "@mosaic-base/common/dist/utils/official-mf-catalog";
import type { MosaicPageMount } from "@mosaic-base/common/dist/utils/mosaic-link";

/** Structural contracts only; importing types never loads a provider implementation. */
export interface HttpRequestOptions {
  params?: object;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  timeout?: number;
  skipDedup?: boolean;
  redirect?: 'error';
}
export interface HttpReader {
  get<T = unknown>(path: string, options?: HttpRequestOptions): Promise<T>;
}
export interface HttpClient extends HttpReader {
  post<T = unknown>(path: string, body?: unknown, options?: HttpRequestOptions): Promise<T>;
  put<T = unknown>(path: string, body?: unknown, options?: HttpRequestOptions): Promise<T>;
  patch<T = unknown>(path: string, body?: unknown, options?: HttpRequestOptions): Promise<T>;
  delete<T = unknown>(path: string, options?: HttpRequestOptions): Promise<T>;
}
export interface HttpPolicy {
  credentials?: RequestCredentials;
  headers?: Readonly<Record<string, string>>;
}
export interface HttpService {
  forContext(policy?: HttpPolicy & { signal?: AbortSignal }): HttpClient;
  dispose?(): void | Promise<void>;
}
export interface Subject { realmKey: string; userId: string | null }
export interface StorageArea {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
export interface ScopedStorage {
  get<T = unknown>(key: string): T | null;
  set(key: string, value: unknown, ttlMs?: number): void;
  clear(): void;
  forUser(): ScopedStorage;
}
export interface StorageService {
  scope(capability: string, options?: { signal?: AbortSignal }): ScopedStorage;
  clearUser(): void;
  dispose?(): void | Promise<void>;
}
export type Target = 'browser' | 'node';
export interface ModuleDefinition {
  key: string;
  target: Target;
  entry: string;
  expose: string;
  enabled: boolean;
  contractMajor?: number;
  producer?: string;
  version?: string;
}
export interface RegistrySnapshot {
  generation?: OfficialMfGeneration;
  revision: number;
  target: Target;
  capabilities: Readonly<Record<string, ModuleDefinition>>;
}
export interface RegistryPair { node: RegistrySnapshot; browser: RegistrySnapshot }
export interface Bootstrap {
  generation?: OfficialMfGeneration;
  appId: string;
  target: Target;
  shell: string;
  bindings: Readonly<Record<string, string>>;
  modules: Readonly<Record<string, ModuleDefinition>>;
  revision?: number;
}
export interface HostContext {
  fetch?: typeof fetch;
  apiBaseUrl?: string;
  storageArea?: StorageArea;
  subject?: Subject;
  httpPolicies?: Readonly<Record<string, HttpPolicy>>;
  capabilityOptions?: Readonly<Record<string, unknown>>;
  contractMajors?: Readonly<Record<string, number>>;
}
export interface FactoryContext {
  appId: string;
  contractMajor?: number;
  target: Target;
  signal: AbortSignal;
  http?: HttpClient;
  storage?: ScopedStorage;
  options?: unknown;
}
export interface Disposable { dispose?(): void | Promise<void> }
export interface CapabilityModule { createSdk(context: FactoryContext): object | Promise<object> }
export type LoadModule = (definition: ModuleDefinition) => Promise<unknown>;
export interface LocaleSnapshot {
  locale: string;
  fallbackLocale: 'en-US';
  supportedLocales: readonly string[];
  source: 'preference' | 'browser' | 'fallback';
}
export interface LocaleReader {
  getLocale(): string;
  getSupportedLocales(): readonly string[];
}
export interface BrowserLocale extends LocaleReader {
  setLocale(locale: string): Promise<void>;
  subscribe(listener: (locale: string) => void): () => void;
}
export interface PortalMountAddress { origin: string; prefix: string; original: string }
export type NavigationHostV2 = { version: 2; mount?: MosaicPageMount };
export type NavigationContext = PortalMountAddress | { primaryRoot: string };
export interface NavigationOptions { local?: boolean }
export interface NavigationSdk {
  href(path: string, options?: NavigationOptions): Promise<string | null>;
  hrefs(paths: readonly string[], options?: NavigationOptions): Promise<(string | null)[]>;
  go(path: string, options?: NavigationOptions): Promise<boolean>;
}
export interface SdkRegistry {
  'mosaic.navigation': NavigationSdk;
  'mosaic.http': HttpService;
  'mosaic.storage': StorageService;
  'mosaic.locale': LocaleReader | BrowserLocale;
  'platform.navigation': NavigationSdk;
  'platform.http': HttpService;
  'platform.storage': StorageService;
  'platform.locale': LocaleReader | BrowserLocale;
}
export interface Shell {
  readonly appId: string;
  getSdk<K extends keyof SdkRegistry>(capability: K): Promise<SdkRegistry[K]>;
  dispose(options?: { forgetUser?: boolean }): Promise<void>;
}
export interface ShellOptions {
  bootstrap: Bootstrap;
  host: HostContext;
  loadModule: LoadModule;
  loadTimeoutMs?: number;
  report?: (capability: string, status: 'loading' | 'ready' | 'error', error?: unknown) => void;
}
