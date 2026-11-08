/** Shared by rendered documentation and the actual snippet compiler/runtime check. */
const contracts = `import type { Shell } from '@mosaic-base/shell';
import type { ArticleSDK, SiteSDK, I18nSDK } from '@mosaic-base/client-sdk';
import type { AuthClient, ServerAuthClient } from '@mosaic-base/auth-sdk';
// Declare once in your application's type contract, never import SDK implementations.
declare module '@mosaic-base/shell/contracts' {
  interface SdkRegistry {
    'site.config': Pick<SiteSDK, 'getConfig'>;
    'content.articles': Pick<ArticleSDK, 'list' | 'getBySlug' | 'getPreview' | 'search'>;
    'i18n.messages': Pick<I18nSDK, 'load' | 't' | 'clearCache' | 'refresh'>;
    'auth.client': AuthClient | ServerAuthClient;
  }
}
`;
export const examples = {
  browser: `${contracts}
import { createModuleLoader, readPublicBootstrap, startShell } from '@mosaic-base/shell/bootstrap';
export async function createBrowserApplication(appId: string) {
  const bootstrap = await readPublicBootstrap(appId);
  return startShell({ bootstrap, loader: createModuleLoader({ target: 'browser' }),
    host: { apiBaseUrl: new URL('/api', location.origin).href } });
}
export async function readPublishedArticles(shell: Shell) {
  const articles = await shell.getSdk('content.articles');
  return articles.list({ language: 'en-US', page: 1, pageSize: 10 });
}`,
  server: `${contracts}
import type { Bootstrap } from '@mosaic-base/shell';
import { startShell } from '@mosaic-base/shell/bootstrap';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';
const loader = createNodeModuleLoader(); // modules may be shared, user SDK instances may not
export function createPublicReader(bootstrap: Bootstrap, apiBaseUrl: string) {
  return startShell({ bootstrap, loader, host: { apiBaseUrl,
    capabilityOptions: { 'i18n.messages': { cacheTtlMs: 0 } } } });
}
// Read protected Node bootstrap with server-sdk and explicit grant/owner.
// Create/dispose one Shell per SSR operation/request; public HTTP omits Cookie.
// Pass that startup configuration's browser projection to hydration.`,
  site: `${contracts}
export async function readSite(shell: Shell, language = 'en-US') {
  const sdk = await shell.getSdk('site.config');
  const site = await sdk.getConfig(language);
  return { title: site.seo.title || site.name, description: site.description,
    logo: site.logoUrl, copyMissing: site.copyMissing, actualLanguage: site.language };
}`,
  articles: `${contracts}
export async function readArticle(shell: Shell, slug: string) {
  const articles = await shell.getSdk('content.articles');
  const article = await articles.getBySlug(slug, 'en-US');
  return article && { title: article.title, html: article.content, translations: article.translations };
}
// Null means missing/unpublished; service failures throw and need retry feedback.`,
  i18n: `${contracts}
export async function readSearchHint(shell: Shell, locale: string) {
  const reader = await shell.getSdk('i18n.messages');
  const messages = await reader.load('portal', locale);
  return messages['blog.searchPlaceholder'] || 'Search articles…';
}
export async function refreshTranslations(shell: Shell, locale: string) {
  return (await shell.getSdk('i18n.messages')).refresh('portal', locale);
}
export async function invalidateTranslations(shell: Shell) {
  (await shell.getSdk('i18n.messages')).clearCache();
}
// Browser defaults: cacheTtlMs=60_000. Explicit server factory options use TTL0.`,
  auth: `${contracts}
export async function beginPublishedMethod(shell: Shell, connectionKey: string) {
  const auth = await shell.getSdk('auth.client') as AuthClient; // browser mapping
  const result = await auth.begin({ connectionKey });
  if (result.error) throw new Error(result.error.message);
  return result.data;
}
export async function signOut(shell: Shell) {
  return (await shell.getSdk('auth.client') as AuthClient).signOut();
}
// The Auth MF's createAuthShellHost owns verified identity transitions and disposal.
// Set auth.client's HTTP credentials policy explicitly; never replay a business write.`,
  authServer: `${contracts}
export async function readRequestUser(shell: Shell) {
  const auth = await shell.getSdk('auth.client');
  return auth.getUser();
}
// Create the request Shell with only auth.client's Cookie policy and realmKey option.
// Dispose in the request owner. Node SDK is read-only; renewal is a writable boundary.`,
  authUi: `import { AuthProvider, AuthPanel } from '@mosaic-base/auth-ui';
import type { AuthClient } from '@mosaic-base/auth-sdk';

// Pass the selected instance; the application owns its lifecycle.
export function Login({ client }: { client: AuthClient }) {
  return (
    <AuthProvider realmKey="default-client" client={client}>
      <AuthPanel appearance={{ theme: 'system', variant: 'card' }} />
    </AuthProvider>
  );
}`,
  service: `import { OptimusServerSdk } from '@mosaic-base/server-sdk';

export function createServiceIdentity(apiBaseUrl: string, serviceKey: string,
                                      serviceIdentitySecret: string) {
  return new OptimusServerSdk({
    baseUrl: apiBaseUrl,
    serviceKey,
    serviceIdentitySecret, // server-only, this service's derived secret
    cacheTtlMs: 0,
  });
}
// A service must never receive the platform master secret.`,
  media: `import { PlatformClient } from '@mosaic-base/platform-client';

export async function uploadImage(apiBaseUrl: string, userToken: string, buffer: Buffer, uploadId: string) {
  const platform = new PlatformClient({ baseUrl: apiBaseUrl });
  return platform.uploadFile(
    { buffer, mimetype: 'image/png', originalname: 'diagram.png' },
    { token: userToken, uploadId, business: 'user-media', needThumbnail: true },
  );
}
// Node server only. Reuse uploadId for an explicit retry of the same bytes.
// Client uploads stay private; use contentUrl or platform.downloadFile(id, { token }).`,
  embed: `import { init, onContextChange, requestToken } from '@mosaic-base/admin-embed';

export async function connectAdministration() {
  const context = await init({ baseOrigin: new URL(document.baseURI).origin });
  const unsubscribe = onContextChange(({ locale, theme }) => {
    document.documentElement.lang = locale;
    document.documentElement.dataset.theme = theme;
  });
  return { context, unsubscribe, refreshIdentity: requestToken };
}
// Keep the delegated token in memory. Backend still checks every operation.`,
  errors: `${contracts}
export async function loadWithFeedback(shell: Shell) {
  try {
    const articles = await shell.getSdk('content.articles');
    const result = await articles.list({ language: 'en-US' });
    return { state: result.items.length ? 'ready' : 'empty', articles: result.items };
  } catch { return { state: 'unavailable', message: 'Reload to try again.' }; }
}`,
} as const;
export type ExampleId = keyof typeof examples;
