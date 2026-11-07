# Mosaic Site — the default site on Mosaic Shell

Mosaic Site is the default customer-facing site and the reference for how an application plugs into the platform. The package is `@mosaic-base/reference-site` (directory `packages/mosaic-site`), and it runs as a standalone Next application with a home page, a bilingual blog, docs/search, media display, previews, SEO and an optional sign-in UI. It obtains its SDKs through the current application's Shell/MF mappings instead of bundling the default platform SDKs. Portal owns the server-side entry: the two can run as one process or as separate processes, and Shell itself requires neither the pages nor the layouts.

## Capabilities it consumes

| Capability | What the site uses it for |
| --- | --- |
| `site.config` | Site branding, SEO and language on every SSR pass; page headers update on browser soft navigation |
| `content.articles` | Published lists and detail, draft previews with an explicitly authorized token, live docs examples |
| `i18n.messages` | SSR with TTL 0, blog and 404 copy; a separate CSR example, per-language caching and explicit clearing |
| `content.dynamic` | Marketing components reading existing public dictionary content; on failure the page keeps the copy it was given |
| `auth.client` | The selected browser/Node Auth MF, sign-in/profile and real identity-expiry notifications |
| `platform.http` / `platform.storage` | The selected base MFs; public reads carry no identity, and user caches are scoped by application/realm/userId |

`src/platform/server.ts` reads the authorized application mapping and the request-scoped Shell/SDK at startup. `src/platform/browser.tsx` (the `SiteRuntime`) handles optional Auth, rebuilding after identity changes, capability acquisition and error recovery — it uses the official Shell interfaces rather than a second Shell implementation. The asynchronous `getSdk` stays available for on-demand capabilities, and the generic `ShellProvider`/`useSdk` suits locally preloaded regions; an optional module must never delay the SSR body of the whole page.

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
pnpm --filter @mosaic-base/reference-site build
pnpm --filter @mosaic-base/portal build
```

Only browser MF artifacts belong in `public/mf`; Node artifacts stay on internal HTTP addresses. For development you can start a loopback Node source with `node examples/mosaic-shell/scripts/serve-node-mf.mjs`: Shell at `/mf/shell`, content and translations at `/mf/i18n`, auth at `/mf/auth`, each ending in `mf-manifest.json`. The standard Compose setup serves Node artifacts from Core's private network at `/_mosaic/mf/node/{producer}/` and needs no extra artifact service.

## Configuration and startup

The standard Compose and Zeabur Core entry points create the initial sub-modules, their owning services and the application mapping for the default site, preserving selections already saved in the admin console. For an independent development run or a custom composition, register them under **Services → MF & applications** in the admin console. Grant the owning service `shell-config:read` explicitly; service-derived secrets are placed in the process environment by the deployer only and must never enter an MF form or a public configuration.

| MF producer | expose / mapping |
| --- | --- |
| Shell | `./runtime` (the site Shell); `./http` → `platform.http`; `./storage` → browser `platform.storage` |
| Content and translations | `./site` → `site.config`; `./articles` → `content.articles`; `./sdk` → `i18n.messages`; `./dynamic` → `content.dynamic` |
| Auth | `./sdk` → `auth.client`; configured per browser/node artifact |

Browser addresses come from this site's `/mf/shell/`, `/mf/content/` and `/mf/auth/`. Node addresses use the internal source, and a single application registers its node and browser mappings separately. Server-side, provide `MOSAIC_API_URL`, `MOSAIC_APP_ID` (default `mosaic-site`), `MOSAIC_SERVICE_KEY` and `MOSAIC_SERVICE_IDENTITY_SECRET` (or `MOSAIC_SERVICE_IDENTITY_SECRET_FILE`, read by the server only); `MOSAIC_AUTH_REALM` is optional and defaults to `default-client`. Inject real values through a protected environment.

By default the site starts from Portal on port 8086:

```sh
pnpm --filter @mosaic-base/portal start
```

For development use Portal's dev command; the standalone site's `dev`/`start` defaults to 8184 and is meant to be combined with Portal's `MOSAIC_SITE_URL`. `MOSAIC_SITE_OUTPUT_DIR` points acceptance runs at a separate Next output directory. Admin saves do not hot-swap an existing instance — a Node restart picks up new configuration, and hydration uses the browser projection of that same configuration batch.

Authentication, cookies and redirect boundaries are covered in [application authentication](docs/AUTH_USAGE.md). A public page does not initialize Auth just because a sign-in entry is mounted: the module is assembled only when a login, an authentication/profile route or an already server-verified identity requires it. Removing the Auth mapping still lets anonymous visitors read public content; profile pages need Auth configured explicitly.

## Verify

```sh
pnpm --filter @mosaic-base/reference-site typecheck
pnpm --filter @mosaic-base/reference-site exec jest --config jest.config.cjs --runInBand
pnpm --filter @mosaic-base/reference-site check:doc-examples --compile-only
pnpm --filter @mosaic-base/core exec tsc -p tsconfig.build.json
node packages/mosaic-site/scripts/acceptance.mjs
```

The acceptance script reuses a real Core with the real Setup/admin API, local password/session handling and file storage. It copies the site source and the Portal build into a temporary whitelisted directory, builds the current production site there and runs both the default composition and the standalone renderer; Next never reads the experience `.env.local` and never overwrites an existing `.next`. It creates only its own temporary SQLite database, files, logs and processes, cleans up afterwards and leaves experience data untouched. Coverage includes publish/withdraw/missing translation, authorized previews, PNG bytes and private denial, translation SSR/CSR, sign-in/renewal/cross-tab sign-out, the standalone renderer, bilingual docs and real MF examples. Results and screenshots land in the ignored `packages/mosaic-site/artifacts/site-shell-closure`, including real capability failures, explicit retries, theme switching and narrow-screen recovery in both languages.

The TypeScript shown in the docs comes from `src/components/docs/examples.ts`, and the same code is compiled by `check:doc-examples`. Run its real-read check with an isolated `MOSAIC_API_URL` plus application and service identity. Page content, directory and search all come from the same bilingual catalog — there is no restored static sample search or placeholder page. Legacy SDK delegations without real consumers and three outdated API debug pages were removed; the docs keep only real interface examples.
