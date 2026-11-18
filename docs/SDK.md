# SDK guide

The product is Mosaic Base (short: Mosaic) and owned packages are published under `@mosaic-base/*`. Package names and SDK export names are separate concerns: existing Optimus class/factory names are still the real exports, and the remaining rename work is tracked in [naming](NAMING.md). Consume packages from this repository's workspace and its actual build artifacts — do not assume any target version exists on public npm. Out-of-repo applications and packages install, build and deploy on their own through the [developer kit](DEVELOPER_KIT.md); they never borrow platform source or `node_modules`.

Out-of-repo installs use the [developer kit](DEVELOPER_KIT.md). Its first internal closure contains Shell, AuthSDK/AuthUI, ClientSDK, ServerSDK, admin-embed, plus brand/site-contract/permission — `platform-client` is not in that closure. The generated business SDK and the second Next consumer have their own independent builds and real container/MF acceptance; the scope is listed in the developer kit's delivery matrix.

## Which SDK for which job

| Capability | Package and current usage | Where it runs |
| --- | --- | --- |
| Site, published articles, collections/dynamic content, entries, plain HTTP | [client-sdk](../packages/client-sdk/README.md) | Browser or public SSR; contains no Auth client |
| Login configuration, sessions, auth transactions | [auth-sdk](../packages/auth-sdk/README.md) | Browser client, or a server-side client created per request |
| React login panels and context | [auth-ui](../packages/auth-ui/README.md) | React; depends on the standalone AuthSDK |
| Service identity, introspection, internal service calls | [server-sdk](../packages/server-sdk/README.md) | Node server side; service-specific derived secrets never reach a browser |
| User-delegated uploads, short links, environment reads | [platform-client](../packages/platform-client/README.md) | Node server side; identity requirements follow each API — a service identity never substitutes for a user identity |
| Controlled admin page handshake, context and identity renewal | [admin-embed](../packages/admin-embed/README.md) | Admin sub-application browser pages; not a customer-facing identity protocol |

Mosaic Shell provides the runtime MF SDKs described in the [architecture](../openspec/changes/archive/2026-10-17-headless-capability-foundation/architecture.md) and [design](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md) records. The default site already consumes the site, article, entry and Auth MFs through the current application mapping; Portal owns only server-side access.

At runtime, domain SDKs always come from Shell's current mapping. The workspace packages in the table above organize the production implementation, types and adapters — they are not a second set of static default clients to fall back on.

## Where packages come from

Inside the repository, install with the pinned Node/pnpm versions and build the packages you need plus their workspace dependencies. Out of the repository, install through the [developer kit](DEVELOPER_KIT.md).

## Build and verify

The admin write protocol for articles, conflict handling and fixed-snapshot previews are covered by the [content guide](CONTENT.md); the public ArticleSDK still only reads the published projection.

Files go through the existing media API and the user-delegated upload interface — no per-vendor browser storage SDK is needed for RustFS, R2, Supabase, AWS S3 or TOS. Connections, credentials and upload-purpose rules are managed by Core; public/private status and article reference rules stay uniform across the platform. `platform-client.uploadFile` retries explicitly by reusing the same `uploadId`, accepts only a real user identity, and returns the confirmed connection identity plus the authenticated `contentUrl`; private bytes are read back with `downloadFile`. Callers never submit a vendor, bucket or physical object key. Variables, service boundaries and the cloud items still to be verified are in [storage](STORAGE.md).

Documentation examples are compiled by these commands from the repository root:

```sh
pnpm --filter @mosaic-base/default-site check:doc-examples --compile-only
pnpm --filter @mosaic-base/default-site check:doc-examples
pnpm --filter @mosaic-base/default-site test:documentation
```

- `--compile-only` compiles the shared examples and needs no running Core.
- The plain `check:doc-examples` also compiles the [shared documentation code](../packages/zone-content/src/components/docs/examples.ts) and runs the applicable public API / anonymous-session reads; it needs an isolated Core plus explicit service identity configuration for that application.
- `test:documentation` checks the real bilingual docs, table of contents, search, SSR/CSR and narrow-screen/theme rendering; it needs Portal and Core running. None of these commands perform real cloud authorization, SMS/email delivery or arbitrary business writes.

Public SSR uses an absolute API URL and never puts user cookies or `Authorization` headers into a shared client. Browsers use same-origin `/api`. The ServerAuthSDK is created per request, and server-side secrets are used only inside protected process environments.

## Content and runtime rules

- Public documentation content, sidebar, search and on-page table of contents all read the same [bilingual catalog](../packages/zone-content/src/components/docs/content.ts). New pages must be added there — do not maintain separate fake search data.
- Documentation defaults to English and is selected with `?locale=zh-CN` or `?locale=en-US`. Documentation language is managed separately from article/site language settings.
- Article and site SDKs merge only in-flight reads; the entries SDK caches with a 60-second TTL by default. Saving in the admin console does not push updates to every open application — see the [entries guide](TRANSLATIONS.md).
- Documentation covers the delivered Shell/MF, Zone/Notes user flows and the app skill. Out-of-repo artifacts and deployments come from the developer kit. Public npm releases and local artifact delivery are tracked separately.

## Shell / MF integration

Standalone [Mosaic Shell](../packages/shell/README.md) and the [minimal Next consumer](../examples/shell-consumer/README.md) provide the base host, per-surface MF, structured HTTP/storage and real entries. Admin registration and application mapping are wired to the real bootstrap; admin permission, Node service authorization/owner and public projections are verified separately. Business applications obtain their SDK by capability name; React uses `useSdk` with preloading, and the examples include real SSR/CSR.

Domain SDKs must take an injected HTTP contract — base HTTP has no built-in auth refresh. The Auth MF supports real platform login, per-request SSR, writable-boundary renewal, logout and identity-scope rebuild, and AuthUI explicitly receives the selected instance. The default site has verified SSR, content, media, documentation and cross-tab logout; the Notes Zone user flow passed its own acceptance. The standard production combination is in [self-hosting](SELF_HOSTING.md), out-of-repo delivery uses the developer kit, and public-network/extra cloud combinations are verified separately.

The standalone [Notes reference](../examples/mosaic-notes/README.md#select-the-shell-and-mf-capabilities) ships its own `notes.personal` MF, type declarations and user CRUD consumption: the browser explicitly sends same-origin credentials, Node forwards the access cookie per request, and the backend independently verifies project/user ownership. Adding a new domain capability never requires changing Shell or Core business routes.

### Public language preference

Select the Shell producer's `./locale` export as `platform.locale` in the application mapping. On Node, call `readRequestLocale({ apiBaseUrl, headers })` from `@mosaic-base/shell/bootstrap` once per incoming request (the base ends in `/api`). Pass that snapshot via `host.capabilityOptions['platform.locale']` and serialize the snapshot for browser hydration. The Node capability has only `getLocale()` and `getSupportedLocales()`. The read adapter forwards only the language Cookie and browser language hint; it never forwards session credentials.

On the browser, create `createBrowserLocaleHost(initialSnapshot)` once per document and pass the same host to each mounted Shell with `host.capabilityOptions['platform.locale']`. The adapter uses the same-origin `/api/public/locale` endpoint, loads the initial language for browser-only apps, and keeps the state across Auth Shell rebuilds. Use the mapped SDK from application code:

```ts
const preference = await shell.getSdk('platform.locale') as BrowserLocale
const stop = preference.subscribe(locale => updateMyView(locale))
await preference.setLocale('zh-CN') // writes only when explicitly called
stop() // or dispose the owning Shell
```

Type `BrowserLocale` is exported by `@mosaic-base/shell`. A successful save does not navigate. React descendants of `SiteRuntime` can read the reactive preference with `useLocale()` from `@mosaic-base/site-kit/browser`; use the mapped SDK to write. `useSiteLanguage()` gives the application's display language, so a route with its own language can remain fixed while the preference changes. Apps update their server content separately: the default site uses an App Router refresh and the standalone blog requests a page fragment.

Default resolution is saved preference, then the browser's first supported match, then `en-US`. The current preference remains distinct from the language of a particular brand string, entry or article. See [translation entries](TRANSLATIONS.md) for the explicit read pattern.

Administrator login/recovery differs from the customer AuthSDK realm session. The admin's primary identity has its own server-side `sid`; an embed's short-lived delegation is bound to the parent session, and Core introspection rejects a stale delegation after the parent signs out or the credential version changes. Business SDKs never receive the admin's primary cookie or token, and a restricted recovery identity cannot obtain a delegation either. Third-party SDK introspection caches honor their TTL when revoking — see the [admin session guide](ADMIN_LOGIN.md).
