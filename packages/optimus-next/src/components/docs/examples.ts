/** Displayed verbatim by the docs and compiled by scripts/check-doc-examples.mjs. */
export const examples = {
  browser: `import { createOptimusClient } from '@mosaic-base/client-sdk';

const client = createOptimusClient({ apiBaseUrl: '/api', appId: 'my-app' });
export async function readPublishedArticles() {
  return client.article.list({ language: 'en-US', page: 1, pageSize: 10 });
}`,
  server: `import { BaseHttpService, createOptimusClient } from '@mosaic-base/client-sdk';

export function createPublicReader(apiBaseUrl: string) {
  return createOptimusClient({
    appId: 'my-site',
    http: new BaseHttpService({
      baseURL: apiBaseUrl, // absolute URL, e.g. https://your-site.example/api
      timeout: 8000,
      withCredentials: false,
    }),
    i18n: { cacheTtlMs: 0 },
  });
}
// Public SSR: do not attach a visitor's Cookie or Authorization.
// Memoize within one render request when needed.`,
  site: `import { createOptimusClient } from '@mosaic-base/client-sdk';

export async function readSite(apiBaseUrl: string, language = 'en-US') {
  const client = createOptimusClient({ apiBaseUrl, appId: 'my-site' });
  const site = await client.site.getConfig(language);
  return {
    title: site.seo.title || site.name,
    description: site.description,
    logo: site.logoUrl,
    copyMissing: site.copyMissing,
    actualLanguage: site.language,
  };
}`,
  articles: `import { createOptimusClient } from '@mosaic-base/client-sdk';

export async function readArticle(apiBaseUrl: string, slug: string) {
  const client = createOptimusClient({ apiBaseUrl, appId: 'my-blog' });
  const article = await client.article.getBySlug(slug, 'en-US');
  if (article === null) return null; // HTTP 404 only
  return {
    title: article.title,
    html: article.content,
    translations: article.translations,
  };
}
// Network errors, 5xx and invalid responses throw. Show retry feedback.`,
  i18n: `import { BaseHttpService, I18nSDK } from '@mosaic-base/client-sdk';

const reader = new I18nSDK(
  new BaseHttpService({ baseURL: '/api' }),
  { cacheTtlMs: 60_000 },
);
export async function readSearchHint(locale: string) {
  const messages = await reader.load('portal', locale);
  return messages['blog.searchPlaceholder'] || 'Search articles…';
}
export function invalidateTranslations() {
  reader.clearCache(); // the next load reads the API again
}`,
  auth: `import { createBrowserAuthClient } from '@mosaic-base/auth-sdk';

const auth = createBrowserAuthClient({ apiBaseUrl: '/api', realmKey: 'default-client' });
export async function beginPublishedMethod(connectionKey: string) {
  const config = await auth.getConfig();
  if (config.error) throw new Error(config.error.message);
  const method = config.data.methods.find(item => item.connectionKey === connectionKey);
  if (!method) throw new Error('This method is not published');
  const result = await auth.begin({ connectionKey: method.connectionKey });
  if (result.error) throw new Error(result.error.message);
  return result.data; // render form, redirect or local custom-ui by its mode
}
export const readVerifiedUser = () => auth.getUser();
export const signOut = () => auth.signOut();`,
  authServer: `import { createServerAuthClient } from '@mosaic-base/auth-sdk';

export async function readRequestUser(apiBaseUrl: string, requestHeaders: Headers) {
  const auth = createServerAuthClient({
    apiBaseUrl,
    realmKey: 'default-client',
    requestHeaders,
  });
  try { return await auth.getUser(); }
  finally { auth.dispose(); }
}
// Create per incoming request. Cookie refresh belongs in a writable response.`,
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

export async function uploadImage(apiBaseUrl: string, userToken: string, buffer: Buffer) {
  const platform = new PlatformClient({ baseUrl: apiBaseUrl });
  return platform.uploadFile(
    { buffer, mimetype: 'image/png', originalname: 'diagram.png' },
    { token: userToken, business: 'article-image' },
  );
}
// Node server only. Authorization remains tied to the requesting user.`,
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
  errors: `import { createOptimusClient } from '@mosaic-base/client-sdk';

export async function loadWithFeedback(apiBaseUrl: string) {
  const client = createOptimusClient({ apiBaseUrl });
  try {
    const result = await client.article.list({ language: 'en-US' });
    return { state: result.items.length ? 'ready' : 'empty', articles: result.items };
  } catch (error) {
    return { state: 'unavailable', message: 'Reload to try again.' };
  }
}`,
} as const;
export type ExampleId = keyof typeof examples;
