# Mosaic Site — the default site on Mosaic Shell

The bundled home is `/`. Portal passes original paths to registered applications, including any language routes an application expressly declares. The default site links and indexes concrete entries. It reads the visitor's saved language or browser preference and otherwise falls back to English. Its language menu saves the choice and updates server-rendered content without reloading the document. The default language in site configuration is still used for missing localized brand copy.

Mosaic Site is the default customer-facing site and the reference for how an application plugs into the platform. The package is `@mosaic-base/default-site` (directory `packages/default-site`), and it runs as a standalone Next application with a configurable home, site navigation, localized 404, SEO, sign-in and a profile. Blog, docs, previews and marketing pages are independent applications. The default site obtains its SDKs through the current application's Shell/MF mappings. Portal owns the server-side entry: the two can run as one process or as separate processes, and Shell itself requires neither the pages nor the layouts.

## Capabilities it consumes

| Capability | What the site uses it for |
| --- | --- |
| `site.config` | Site branding, SEO and language on every SSR pass; page headers update on browser soft navigation |
| `platform.locale` | Request preference and enabled options, plus same-origin save and subscriptions in the browser |
| `i18n.messages` | Optional CMS overrides of the built-in 404 copy |
| `content.dynamic` | Published `home.*` entries such as the title, introduction and highlights; otherwise the home uses brand copy and available app links |
| `auth.client` | The selected browser/Node Auth MF, sign-in/profile and real identity-expiry notifications |
| `platform.http` | Base provider for these SDKs; public reads carry no identity |

The default deployment also has compatibility bindings for `content.articles` and `platform.storage`; default page rendering does not use them directly.

The `site-kit` server adapter reads the authorized application mapping and creates request-scoped SDKs. Its browser `SiteRuntime` handles optional Auth, rebuilding after identity changes, capability acquisition and error recovery. The default site's account menu and profile use the server-verified session during the first browser handoff. A failed verification or a changed identity removes that projection. The account entry opens a login dialog in place; `/auth` is the standalone fallback. Normal Next navigation within the app and document navigation between Zones use no custom page transition.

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

Only browser MF artifacts belong in `public/mf`; Node artifacts stay on internal HTTP addresses. For development you can start a loopback Node source with `node examples/shell-consumer/scripts/serve-node-mf.mjs`: Shell at `/mf/shell`, content and translations at `/mf/i18n`, auth at `/mf/auth`, each ending in `mf-manifest.json`. The standard Compose setup serves Node artifacts from Core's private network at `/_mosaic/mf/node/{producer}/` and needs no extra artifact service.

## Configuration and startup

The standard Compose and Zeabur Core entry points create the initial sub-modules, their owning services and the application mapping for the default site, preserving selections already saved in the admin console. For an independent development run or a custom composition, register them under **Services → MF & applications** in the admin console. Grant the owning service `shell-config:read` explicitly; service-derived secrets are placed in the process environment by the deployer only and must never enter an MF form or a public configuration.

| MF producer | expose / mapping |
| --- | --- |
| Shell | `./runtime` (the site Shell); `./http` → `platform.http`; `./storage` → browser `platform.storage`; `./locale` → `platform.locale` on both targets |
| Content and translations | `./site` → `site.config`; `./articles` → `content.articles`; `./sdk` → `i18n.messages`; `./dynamic` → `content.dynamic` |
| Auth | `./sdk` → `auth.client`; configured per browser/node artifact |

Browser addresses come from this site's `/mf/shell/`, `/mf/content/` and `/mf/auth/`. Node addresses use the internal source, and a single application registers its node and browser mappings separately. Server-side, provide `MOSAIC_API_URL`, `MOSAIC_APP_ID` (default `mosaic-site`), `MOSAIC_SERVICE_KEY` and `MOSAIC_SERVICE_IDENTITY_SECRET` (or `MOSAIC_SERVICE_IDENTITY_SECRET_FILE`, read by the server only); `MOSAIC_AUTH_REALM` is optional and defaults to `default-client`. Inject real values through a protected environment.

After upgrading an existing deployment, add the Shell's `./locale` module for each target using
the corresponding Shell artifact address above, then add the `platform.locale` binding to each
existing site target in **Services → MF & applications**. Keep the current settings, other bindings
and enablement. API automation can read `GET /api/system/federation/applications/:appId`, add only
the missing bindings and send the same editable fields with `expectedRevision` set to the read
`rowRevision` instead of sending `rowRevision` itself. On a conflict, re-read and reconcile before
retrying. Restart the site host after saving; the startup composition only creates absent
applications. Without the browser binding the site remains readable, with the picker hidden.
Configure the same `MOSAIC_PORTAL_PUBLIC_URL` on Core and Portal for same-origin writes.

By default the site starts from Portal on port 8086:

```sh
pnpm --filter @mosaic-base/portal start
```

For development use Portal's dev command; the standalone site's `dev`/`start` defaults to 8184 and is meant to be combined with Portal's `MOSAIC_SITE_URL`. `MOSAIC_SITE_OUTPUT_DIR` points acceptance runs at a separate Next output directory. Admin saves do not hot-swap an existing instance — a Node restart picks up new configuration, and hydration uses the browser projection of that same configuration batch.

Authentication, cookies and redirect boundaries are covered in [application authentication](docs/AUTH_USAGE.md). A public page does not initialize Auth just because a sign-in entry is mounted: the module is assembled only when a login, an authentication/profile route or an already server-verified identity requires it. Removing the Auth mapping still lets anonymous visitors read public content; profile pages need Auth configured explicitly.

## Verify

```sh
pnpm --filter @mosaic-base/default-site typecheck
pnpm --filter @mosaic-base/default-site exec jest --config jest.config.cjs --runInBand
pnpm --filter @mosaic-base/default-site check:doc-examples --compile-only
pnpm --filter @mosaic-base/core exec tsc -p tsconfig.build.json
node packages/default-site/scripts/acceptance.mjs
```

The acceptance script reuses a real Core with the real Setup/admin API, local password/session handling and file storage. It copies the site source and the Portal build into a temporary whitelisted directory, builds the current production site there and runs both the default composition and the standalone renderer; Next never reads the experience `.env.local` and never overwrites an existing `.next`. It creates only its own temporary SQLite database, files, logs and processes, cleans up afterwards and leaves experience data untouched. Coverage includes publish/withdraw/missing translation, authorized previews, PNG bytes and private denial, translation SSR/CSR, sign-in/renewal/cross-tab sign-out, the standalone renderer, bilingual docs and real MF examples. Results and screenshots land in the ignored `packages/default-site/artifacts/site-shell-closure`, including real capability failures, explicit retries, theme switching and narrow-screen recovery in both languages.

To include the standalone blog in locale acceptance, prepare its external release with the
[Developer Kit](../../examples/deploy-platform-blog/README.md), install dependencies and build its
browser asset in that release directory. Set `MOSAIC_LOCALE_BLOG_RELEASE` to the directory when
running `acceptance.mjs`. The isolated run covers the signed Gateway, `/blog` navigation, same-address
language switching, source fallback, legacy links, SDK login, and comment review for the displayed
translation. The running experience site is untouched.

The TypeScript shown in the docs comes from `src/components/docs/examples.ts`, and the same code is compiled by `check:doc-examples`. Run its real-read check with an isolated `MOSAIC_API_URL` plus application and service identity. Page content, directory and search all come from the same bilingual catalog — there is no restored static sample search or placeholder page. Legacy SDK delegations without real consumers and three outdated API debug pages were removed; the docs keep only real interface examples.
