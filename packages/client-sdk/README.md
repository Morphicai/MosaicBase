# @mosaic-base/client-sdk

Examples use the Mosaic generation. For a host that also runs against a legacy projection, use `officialCapability(bootstrap, id)` for host option keys and `getOfficialSdk(shell, bootstrap, id)` to request a capability.

Business SDK for Mosaic Base: articles, site configuration, collections, dynamic content, i18n and HTTP requests. Authentication is provided by the independent `@mosaic-base/auth-sdk`; this package does not expose an Auth client or Provider bridge.

Current source/build availability and package selection are documented in the [SDK guide](../../docs/SDK.md). Do not assume a public npm release exists for this source version. The [Mosaic official site](https://github.com/Morphicai/mosaic-site) provides bilingual capability examples at `/docs/sdk` and compiles them with `pnpm check:examples`.

Runtime domain SDKs are delivered by the selected browser/Node MF. The package organizes implementation and types; new business pages obtain instances through Shell, rather than constructing a default aggregate. Build with `pnpm --filter @mosaic-base/client-sdk build:mf`.

| Expose | Capability |
| --- | --- |
| `./site` | `mosaic.site.config` |
| `./articles` | `mosaic.content.articles` |
| `./sdk` | `mosaic.i18n` |
| `./dynamic` | `mosaic.content.dynamic` |
| `./entries` | `mosaic.content.entries` |

```ts
// After declaring the application's capability contracts:
const articles = await shell.getSdk('mosaic.content.articles');
const siteReader = await shell.getSdk('mosaic.site.config');
const list = await articles.list({ language: 'en-US', page: 1 });
```

## Languages

Articles and the site configuration are per-language. Pass the language you want; the SDK never falls back to another one on its own.

```ts
// Articles. A slug is unique only within a language, so pass the language when reading by slug.
const list = await articles.list({ language: 'en-US', page: 1 });
const post = await articles.getBySlug('hello', 'en-US'); // null if there is no en-US article with that slug

// Published translations of this article, with their own slugs (they need not match).
post?.translations; // [{ language: 'zh-CN', slug: 'ni-hao' }]

// Site configuration, resolved for one language.
const site = await siteReader.getConfig('en-US');
site.language;        // the language actually used
site.copyMissing;     // true if this language has no copy yet and the default language's copy was returned
site.enabledLanguages;
```

Omitting the language sends no parameter, and the server uses the site's default language. Requesting a language the site has not enabled is an error for `site.getConfig`, and an empty result for the article methods.

Site configuration includes common branding, SEO and enabled languages. A missing copy for an enabled language returns the default copy with `copyMissing: true` and its actual `language`; it does not invent a translation. The site and article readers require a successful `{code:200,data}` envelope, validate the public shape, throw on failures, and deduplicate only requests that are already in flight. SSR requires an absolute API base URL; browsers can use their same-origin `/api` proxy. See the [site configuration guide](../../docs/SITE_CONFIGURATION.md) for management and Portal behavior.

Browser requests use the platform's HttpOnly Cookie through the host's API proxy when the host enables credentials. `BaseHttpService` has no fixed refresh endpoint: a 401 normally rejects. A host may supply an explicit `refreshSession` callback for a single GET retry; writes are never automatically replayed. Authentication and session notifications remain in `@mosaic-base/auth-sdk` / `@mosaic-base/auth-ui`.

Domain constructors require an injected structural `HttpReader` or `HttpClient`; they no longer create a default HTTP implementation. The aggregate remains only for other staged consumers and implementation tests; the [default site](../default-site/README.md) consumes selected MFs. No implementation fallback is used when a module fails. Build the Shell contracts before this package, or use the workspace's topological build.

## Managed translation entries

The admin translation workspace stores `namespace`, relative `key`, a locale-to-text map and a remark. It is separate from article translations and site language settings.

```ts
const reader = await shell.getSdk('mosaic.i18n');
const labels = await reader.load('portal', 'en-US');
const search = labels['blog.searchPlaceholder'] ?? 'Search articles…';
reader.clearCache();
```

In SSR, inject an absolute API URL into a request/operation-scoped Shell; public readers omit identity. The anonymous API is `GET /api/i18n/:namespace?locale=en-US`, returning `{code:200,data:{namespace,locale,messages}}`. Blank or missing target text falls back to `zh-CN`; a blank source omits the key. Missing namespaces return 404. API failures reject so the application can show its built-in copy. Cached data expires after the configured TTL. Languages and namespaces never share cache entries.

Saving in the admin does not invalidate caches in other applications. `refresh(namespace, locale)` bypasses only the selected cache and pending request, leaving other scopes intact. Clearing or refreshing during an in-flight request prevents its older response from repopulating the new cache; the original caller may still receive its snapshot. See the [translation guide](../../docs/TRANSLATIONS.md).

The official site's `/docs/sdk/i18n` page demonstrates public translation reads with local fallback. Only selected frontend copy uses managed entries. AI translation is deferred.

Export and import use the same JSON file:

```json
{"namespace":"portal","entries":{"blog.searchPlaceholder":{"translations":{"zh-CN":"搜索文章…","en-US":"Search articles…"},"remark":"Blog search input"}}}
```

Management imports first call `POST /api/system/i18n/import/preview` with the file and explicit `mode: "merge" | "replace"`, then submit the same input to `/import` with the issued `expectedNamespaceRevision`, `previewDigest` and `previewToken`. The server binds actor, purpose, input, mode, revision and actual differences for 15 minutes; stale or altered confirmations reject the entire batch. Both endpoints require management write permission. Merge fills blank or missing translations; replace overwrites all translations and the remark of matching keys, leaving unlisted keys unchanged. Whole batches are validated and committed in a transaction.

Article reads return only published projections with `status: 'published'`. Detail HTTP 404 returns `null`; network errors, other HTTP failures and malformed responses throw. List failures never become empty successful results. Catch errors in the consuming application to show retry feedback.

IDs and slugs are encoded as path components; pass their original values. Returned article IDs are strings. Concurrent identical reads can share an in-flight request; once it completes, the next call reads the server again. There is no article TTL cache to clear after a publication. A v2 draft keeps v1 public until v2 is published; withdrawal makes the detail return `null`.

For SSR, configure an absolute API origin per application/request; for CSR, same-origin `/api` is sufficient. A real SSR consumer and bilingual example are available at the Portal's `/docs/sdk/articles` page. Management writes and authorized draft-preview capabilities stay in the administration application.

## Public server rendering

Use a process-shared Node MF loader with the application's startup configuration. Each operation/request creates a Shell and disposes it in finally; only auth.client receives a request Cookie. Public factories receive credential-free HTTP. Do not share completed SDK instances or responses across requests. The [default application](../default-site/README.md) and its compiled `/docs/sdk` examples demonstrate the actual flow.

The article MF also exposes getPreview(id, token, language): an explicit authorized preview, with 401/404 mapped to null. Tokens bind an exact article, snapshot and language; later saves do not change that content. A removed snapshot throws HTTP 410 so the host can ask for a new preview link. Service failures also throw. It does not read visitor cookies or turn drafts into public articles.
