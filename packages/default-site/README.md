# Mosaic Default Site

The bundled home is `/`. Portal passes original paths to registered applications, including any language routes an application expressly declares. The default site links and indexes concrete entries. It reads the visitor's saved language or browser preference and otherwise falls back to English. Its language menu saves the choice and updates server-rendered content without reloading the document. The default language in site configuration is still used for missing localized brand copy.

Mosaic Default Site is the bundled customer-facing site and a reference for how an application plugs into the platform. The package is `@mosaic-base/default-site` (directory `packages/default-site`), and it runs as a standalone Next application with a configurable home, site navigation, localized 404, SEO, sign-in and a profile. Blog, docs, previews and marketing pages are independent applications. The default site obtains its SDKs by capability ID through the global registry. Portal owns the public entry and proxies to this app’s private runtime. Shell itself requires neither the pages nor the layouts.

## Capabilities it consumes

| Capability | What the site uses it for |
| --- | --- |
| `site.config` | Site branding, SEO and language on every SSR pass; page headers update on browser soft navigation |
| `platform.locale` | Request preference and enabled options, plus same-origin save and subscriptions in the browser |
| `i18n.messages` | Published UI copy for navigation, home, content and account pages |
| `content.dynamic` | Published `home.*` entries such as the title, introduction and highlights; otherwise the home uses brand copy and available app links |
| `auth.client` | The selected browser/Node Auth MF, sign-in/profile and real identity-expiry notifications |
| `platform.http` | Base provider for these SDKs; public reads carry no identity |

The site has no article or blog page and does not load `content.articles`. Site Kit
supplies `localStorage` for the Browser storage provider, which Shell uses for SDK
scopes and identity cleanup.

Applications can consume site-defined public models through `content.entries`.
See the [content SDK guide](../../docs/SDK.md#site-defined-content).

The `site-kit` server adapter reads the authorized registry snapshot and creates request-scoped SDKs. Its browser `SiteRuntime` uses the same revision for optional Auth, capability acquisition and recovery after identity changes. The default site's account menu and profile use the server-verified session during the first browser handoff. A failed verification or a changed identity removes that projection. The account entry opens a login dialog in place; `/auth` is the standalone fallback. Normal Next navigation within the app and document navigation between Zones use no custom page transition.

Default Site and the optional Content Zone compose `SiteLayout` from `@mosaic-base/site-kit/ui`. It includes the shared `SiteHeader` and `SiteFooter`, which are also available individually. Both apps import `@mosaic-base/site-kit/styles.css` for the same theme. Pass published site configuration and the registered navigation from the server, and mount the layout inside `SiteRuntime` for locale and authentication.

`ArticleCover` gives recent posts and article cards an equal-size placeholder when the cover is absent or unavailable. Pass a stable article or category key as `toneKey`. The bundled stylesheet supplies the default 3:2 ratio, and the containing layout can set `--article-cover-ratio`.

Pages, navigation, theme UI, language URLs and application data display belong to this package. Media uses the URLs of real uploaded assets — there is no separate media SDK without consumers. The public SDK creates and disposes a Shell per read, and React's cache only merges work inside a single render; completed article or site reads are never cached across requests. Authentication is isolated per request. When an optional browser capability fails, the SSR body survives with a retry offered, and no stale private profile is shown while the identity is unknown.

If the Shell, a domain MF or the optional Auth module fails to load, the site shows a safe message in the current page language that follows the theme — internal exceptions and remote addresses are never used as UI copy. During reconnection the body stays, a progress state is shown and duplicate restarts are suppressed; after recovery the site re-reads through the selected capability. Ordinary API read failures stay with the business region that owns them, and the site never replays writes automatically.

## Build

From the repository root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mosaic-base/site-contract build
pnpm --filter @mosaic-base/brand build
pnpm --filter @mosaic-base/permission build
pnpm --filter @mosaic-base/server-sdk build
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/auth-sdk build:mf
pnpm --filter @mosaic-base/auth-ui build
pnpm --filter @mosaic-base/default-site build
pnpm --filter @mosaic-base/portal build
```

Core ingests official MF packages and retains published Browser and Node artifacts.
Portal serves the Browser artifacts from the same-origin `/mf/<digest>/` path.
Default Site does not host these assets and does not need its own MF mappings.

## Configuration and startup

The Compose bootstrap registers the renderer as `mosaic-default-site` and gives
it an identity with `shell-config:read`. Set `MOSAIC_API_URL`, `MOSAIC_APP_ID`,
`MOSAIC_SERVICE_KEY` and `MOSAIC_SERVICE_IDENTITY_SECRET_FILE` for an independent
installation. The protected file holds only the renderer service's key. Its
customer Auth realm defaults to `default-client`. Set a consistent public
Portal URL on Core and Portal for same-origin writes. For more details see
[MF registry setup](../../docs/MF_REGISTRY.md).

The home page can show recent posts from enabled built-in content sections.
`MOSAIC_PORTAL_BASE_URL` is the private Portal origin used to read that public feed.
The standard Compose file sets it automatically.

Standard Compose starts `default-site` on private port 8184. Reach it through Portal on 8086.
For source development, run `pnpm dev:site` and configure Portal with
`MOSAIC_SITE_URL=http://127.0.0.1:8184`, or use `pnpm dev:cms` to start both. For production
outside Compose, use [Dockerfile.default-site](../../Dockerfile.default-site) and set
`MOSAIC_SITE_URL` to the private renderer origin in Core and Portal.

`MOSAIC_SITE_OUTPUT_DIR` points acceptance runs at a separate Next output directory. Admin saves
do not hot-swap an existing instance: restart the site to pick up a new registry revision.

Authentication, cookies and redirect boundaries are covered in [application authentication](docs/AUTH_USAGE.md). A public page does not initialize Auth just because a sign-in entry is mounted: the module is assembled only when a login, an authentication/profile route or an already server-verified identity requires it. An unavailable Auth SDK still lets anonymous visitors read public content; profile pages need Auth configured explicitly.

## Verify

```sh
pnpm --filter @mosaic-base/default-site typecheck
pnpm --filter @mosaic-base/default-site exec jest --config jest.config.cjs --runInBand
pnpm --filter @mosaic-base/default-site check:doc-examples --compile-only
pnpm --filter @mosaic-base/core exec tsc -p tsconfig.build.json
node scripts/mf-registry-image-acceptance.mjs
```

The [registry image acceptance](../../docs/MF_REGISTRY.md#verify-locally) verifies the standalone renderer with real Core and Portal containers, full-page Auth and callback. The source acceptance covers the independent deployment blog while this renderer is stopped. Both suites create temporary data and leave the experience environment untouched.

`check:doc-examples` compiles the [retained documentation examples](../../examples/mosaic-official-docs/src/components/docs/examples.ts). The real-read check needs an isolated API URL plus the application's service identity. The default site has no `/docs` route; the independent [official site](https://github.com/Morphicai/mosaic-site) maintains the public documents and runnable examples.

独立 React 宿主可通过 Vite 等打包器从 `@mosaic-base/site-kit/chrome` 按需使用 `SiteHeaderView` 和 `SiteFooterView`，并注入自己的链接组件。Next 宿主可使用已接好站内导航的 `SiteHeader` 和 `SiteFooter`。

工作区内用 Vite 消费这些组件时，将链接的 CommonJS 工作区包纳入 `build.commonjsOptions.include`，可参考店铺的 [Vite 配置](../order-service/storefront-app/vite.config.mjs)。页面加载 `@mosaic-base/site-kit/styles.css`，并让 Tailwind 扫描实际使用的组件。
