# @mosaic-base/client-sdk

Business SDK for articles, site configuration, collections, dynamic content, i18n and HTTP requests. Authentication is provided by the independent `@mosaic-base/auth-sdk`; this package does not expose an Auth client or Provider bridge.

Current source/build availability and package selection are documented in the [SDK guide](../../docs/SDK.md). Do not assume a public npm release exists for this source version. Portal's `/docs/sdk` provides bilingual capability examples; the displayed snippets are compiled and exercised by `pnpm --filter @mosaic-base/portal check:doc-examples`.

```ts
import { createOptimusClient } from '@mosaic-base/client-sdk';

const client = createOptimusClient({ apiBaseUrl: '/api', appId: 'portal' });
const articles = await client.article.list({ page: 1, pageSize: 10 });
```

## Languages

Articles and the site configuration are per-language. Pass the language you want; the SDK never falls back to another one on its own.

```ts
// Articles. A slug is unique only within a language, so pass the language when reading by slug.
const list = await client.article.list({ language: 'en-US', page: 1 });
const post = await client.article.getBySlug('hello', 'en-US'); // null if there is no en-US article with that slug

// Published translations of this article, with their own slugs (they need not match).
post?.translations; // [{ language: 'zh-CN', slug: 'ni-hao' }]

// Site configuration, resolved for one language.
const site = await client.site.getConfig('en-US');
site.language;        // the language actually used
site.copyMissing;     // true if this language has no copy yet and the default language's copy was returned
site.enabledLanguages;
```

Omitting the language sends no parameter, and the server uses the site's default language. Requesting a language the site has not enabled is an error for `site.getConfig`, and an empty result for the article methods.

Site configuration includes common branding, SEO and enabled languages. A missing copy for an enabled language returns the default copy with `copyMissing: true` and its actual `language`; it does not invent a translation. The site and article readers require the successful `{code:200,data}` envelope and validate the public shape, throw on failures and only deduplicates requests in flight. SSR requires an absolute API base URL; browsers can use their same-origin `/api` proxy. See the [site configuration guide](../../docs/SITE_CONFIGURATION.md) for management and Portal behavior.

Browser requests use the platform's HttpOnly Cookie through the host's API proxy when the host enables credentials. `BaseHttpService` has no fixed refresh endpoint: a 401 normally rejects. A host may supply an explicit `refreshSession` callback for a single GET retry; writes are never automatically replayed. Authentication and session notifications remain in `@mosaic-base/auth-sdk` / `@mosaic-base/auth-ui`.

Domain constructors require an injected structural `HttpReader` or `HttpClient`; they no longer create a default HTTP implementation. The aggregate `createOptimusClient` still wires current applications during the staged migration. The new [Shell host](../../examples/mosaic-shell/README.md) consumes the real translation implementation through browser/Node MF; full existing-site migration is tracked separately. Build the Shell contracts before this package, or use the workspace's topological build.

## Managed translation entries

The admin translation workspace stores `namespace`, relative `key`, a locale-to-text map and a remark. It is separate from article translations and site language settings.

```ts
import { BaseHttpService, I18nSDK } from '@mosaic-base/client-sdk';
const reader = new I18nSDK(new BaseHttpService({ baseURL: '/api' }), { cacheTtlMs: 60_000 });
const labels = await reader.load('portal', 'en-US');
const search = labels['blog.searchPlaceholder'] ?? 'Search articles…';
reader.clearCache();
```

In SSR, use an absolute API URL for `BaseHttpService`. The anonymous API is `GET /api/i18n/:namespace?locale=en-US`, returning `{code:200,data:{namespace,locale,messages}}`. Blank or missing target text falls back to `zh-CN`; a blank source omits the key. Missing namespaces return 404. API failures reject so the application can show its built-in copy. Cached data expires after the configured TTL. Languages and namespaces never share cache entries.

The Portal's `/docs/sdk/i18n` contains separate live SSR and CSR examples. Its server reader uses `cacheTtlMs: 0` with request-local memoization; its browser reader uses the default 60-second TTL and an explicit clear/reload action. Saving in the admin does not invalidate caches in other applications. Clearing during an in-flight request prevents its older response from repopulating the new cache; the original caller may still receive its snapshot. See the [translation guide](../../docs/TRANSLATIONS.md).

The Portal's [live documentation page](../optimus-next/src/app/docs/sdk/i18n/page.tsx) demonstrates the same reader as the blog search field. Only selected frontend copy uses managed entries. AI translation is deferred.

Export and import use the same JSON file:

```json
{"namespace":"portal","entries":{"blog.searchPlaceholder":{"translations":{"zh-CN":"搜索文章…","en-US":"Search articles…"},"remark":"Blog search input"}}}
```

`POST /api/system/i18n/import` accepts this file plus `mode: "merge" | "replace"` and requires management write permission. Merge fills blank or missing translations; replace overwrites all translations and the remark of matching keys, leaving unlisted keys unchanged. Whole batches are validated and committed in a transaction.

Article reads return only published projections with `status: 'published'`. Detail HTTP 404 returns `null`; network errors, other HTTP failures and malformed responses throw. List failures never become empty successful results. Catch errors in the consuming application to show retry feedback.

IDs and slugs are encoded as path components; pass their original values. Returned article IDs are strings. Concurrent identical reads can share an in-flight request; once it completes, the next call reads the server again. There is no article TTL cache to clear after a publication. A v2 draft keeps v1 public until v2 is published; withdrawal makes the detail return `null`.

For SSR, configure an absolute API origin per application/request; for CSR, same-origin `/api` is sufficient. A real SSR consumer and bilingual example are available at the Portal's `/docs/sdk/articles` page. Management writes and authorized draft-preview capabilities stay in the administration application.

## Public server rendering

```ts
import { BaseHttpService, createOptimusClient } from '@mosaic-base/client-sdk';
const publicClient = createOptimusClient({
  appId: 'my-site',
  http: new BaseHttpService({ baseURL: 'https://your-platform.example/api', timeout: 8000, withCredentials: false }),
  i18n: { cacheTtlMs: 0 },
});
```

This anonymous client may be shared by public renders; it must not receive per-user Cookie or Authorization headers. Memoize only within your framework's request if current content must appear immediately. Create authenticated server AuthSDK clients per request. The [Portal reference app](../optimus-next/README.md) demonstrates this separation.
