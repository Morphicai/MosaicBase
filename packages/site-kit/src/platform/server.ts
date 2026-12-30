import 'server-only';
import { bindRegistryPair, fallbackLocale, officialCapability, officialModule, readRequestLocale, startShell } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
import type { Bootstrap, LocaleSnapshot, RegistryPair } from '@mosaic-base/shell';
import { MosaicServerSdk } from '@mosaic-base/server-sdk';
import type { NodeCapabilities, SiteCapabilities } from './contracts';
import type { AuthResult, AuthPublicConfig, AuthUser } from '@mosaic-base/auth-sdk';
import { readFileSync } from 'node:fs';

const loader = createNodeModuleLoader();
let configuration: Promise<{ node: Bootstrap; browser: Bootstrap }> | undefined;
export function apiBaseUrl() {
  const value = process.env.MOSAIC_API_URL;
  if (!value) throw new Error('MOSAIC_API_URL must be configured');
  return value.replace(/\/$/, '');
}
export function initializeSiteHost() {
  configuration ??= (async () => {
    const appId = process.env.MOSAIC_APP_ID || 'mosaic-default-site';
    const identitySecret = process.env.MOSAIC_SERVICE_IDENTITY_SECRET || (process.env.MOSAIC_SERVICE_IDENTITY_SECRET_FILE ? readFileSync(process.env.MOSAIC_SERVICE_IDENTITY_SECRET_FILE, 'utf8').trim() : undefined);
    if (!process.env.MOSAIC_SERVICE_KEY || !identitySecret) throw new Error('Site service identity must be configured');
    const sdk = new MosaicServerSdk({ baseUrl: apiBaseUrl(), serviceKey: process.env.MOSAIC_SERVICE_KEY, serviceIdentitySecret: identitySecret });
    return bindRegistryPair(await sdk.getRegistrySnapshot<RegistryPair>(undefined, { format: 3 }), appId);
  })().catch(error => { configuration = undefined; throw error; });
  return configuration;
}

export async function withPublicSdk<K extends keyof SiteCapabilities, T>(key: K, read: (sdk: SiteCapabilities[K]) => Promise<T>): Promise<T> {
  const { node } = await initializeSiteHost();
  const shell = await startShell({ bootstrap: node, loader, host: { apiBaseUrl: apiBaseUrl(), capabilityOptions: { [officialCapability(node, 'mosaic.i18n')]: { cacheTtlMs: 0 } } } });
  try { return await read(await (shell.getSdk as (key: string) => Promise<SiteCapabilities[K]>)(officialCapability(node, key))); }
  finally { await shell.dispose(); }
}

export async function readSiteLocale(headers: Pick<Headers, 'get'>): Promise<LocaleSnapshot> {
  try {
    const initial = await readRequestLocale({ apiBaseUrl: apiBaseUrl(), headers });
    const { node } = await initializeSiteHost();
    if (!officialModule(node, 'mosaic.locale')?.enabled) return initial;
    const localeCapability = officialCapability(node, 'mosaic.locale');
    const shell = await startShell({ bootstrap: node, loader, host: { apiBaseUrl: apiBaseUrl(), capabilityOptions: { [localeCapability]: initial } } });
    try {
      const sdk = await shell.getSdk(localeCapability);
      return { ...initial, locale: sdk.getLocale(), supportedLocales: sdk.getSupportedLocales() };
    } finally { await shell.dispose(); }
  } catch {
    return fallbackLocale();
  }
}

export async function readRequestAuth(headers: Headers, config = false): Promise<{
  session: AuthResult<{ user: AuthUser | null }>;
  publicConfig: AuthResult<AuthPublicConfig> | null;
}> {
  const realmKey = process.env.MOSAIC_AUTH_REALM || 'default-client';
  const cookie = headers.get('cookie');
  let shell: Awaited<ReturnType<typeof startShell>> | undefined;
  try {
    const { node } = await initializeSiteHost();
    const authCapability = officialCapability(node, 'mosaic.auth');
    shell = await startShell({ bootstrap: node, loader, host: { apiBaseUrl: apiBaseUrl(),
      httpPolicies: { [authCapability]: { headers: cookie ? { Cookie: cookie } : {} } },
      capabilityOptions: { [authCapability]: { realmKey } },
    } });
    const sdk = await (shell.getSdk as (key: string) => Promise<NodeCapabilities['mosaic.auth']>)(authCapability);
    const [session, publicConfig] = await Promise.all([sdk.getUser(), config ? readSiteLocale(headers).then(({ locale }) => sdk.getConfig(locale)) : null]);
    return { session, publicConfig };
  } catch {
    const unavailable = { data: null, error: { code: 'service_unavailable', message: 'Identity capability is unavailable', status: 503, retryable: true } } as const;
    return { session: unavailable, publicConfig: config ? unavailable : null };
  } finally { await shell?.dispose(); }
}
