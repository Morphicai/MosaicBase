# Mosaic Base Portal reference application

Next.js reference app consuming the platform over HTTP/SDK, with application-owned pages and fixed navigation. It has no platform database connection or Core entity imports. Its package name is `@mosaic-base/portal`; the source directory remains optimus-next. Optimus SDK export names and runtime protocol identifiers follow the separate [technical naming plan](../../docs/NAMING.md).

## Run

From the workspace root, build shared packages with `pnpm --filter @mosaic-base/client-sdk build`, then run `mx-env run --no-global -- pnpm --filter @mosaic-base/portal dev`. The page server defaults to port8086; Core defaults to8084 and must already be running. Use the existing protected project environment; never include secrets in commands or browser bundles.

`OPTIMUS_GATEWAY_URL` (or `OPTIMUS_API_URL`) configures the server-only platform endpoint, accepting a root or `/api` URL. `NEXT_PUBLIC_OPTIMUS_AUTH_REALM_KEY` chooses the application's published login project; the reference site uses `default-client`. Auth resources retain their own realm/domain policies.

## Consumption boundaries

| Capability | Current consumer | Behavior |
| --- | --- | --- |
| Site and published articles | `src/platform/server.ts` → `src/lib/public-content.ts` | Actual SiteSDK/ArticleSDK, anonymous absolute endpoint, 8s bound, React request memo, no completed content cache |
| Managed text | Same public client → `src/lib/cms-text.ts` | SSR TTL0; selected blog copy and live docs use managed entries with built-in fallback |
| Browser managed text | `/docs/sdk/i18n` | Independent CSR request, locale-separated TTL, clear/reload and error retry |
| Identity | Per-request ServerAuthSDK and AuthUI's browser client | Verified profile, explicit reload/sign-out; no partner/points dependency |
| Media | Public article URLs, authorized preview routes and binary API proxy | Existing publication/private-access boundaries retained |
| Extensions | `src/proxy.ts` → platform route directory → Gateway | Directory contains public paths only; internal service addresses stay server-side |

Homepage, language-prefixed blog, metadata/canonical/hreflang, sitemap/robots, authorized previews, docs and auth routes remain. Missing article404 stays distinct from network/5xx/invalid-contract failures. Header/footer composition belongs to the app; general site configuration remains brand/SEO/languages.

## Developer documentation

`/docs?locale=en-US` and `/docs?locale=zh-CN` provide current installation/Setup, concepts, SDK selection, capability usage, existing application integration and deployment guidance. One bilingual content catalog in `src/components/docs/content.ts` drives article bodies, navigation, search and section links. Examples in `examples.ts` are shared with the compiler/runtime check. Article and translation pages retain actual SSR/CSR reads. New content belongs in that catalog with a route; do not restore prototype search results or placeholder pages.

The optional product blog collection lives in `content/mosaic-blog` at the repository root and is published through the existing CMS. Setup does not import it. Article typography is scoped to sanitized rich text; runtime theme variables are connected to Tailwind utilities.

The `src/services` and development-only business pages retain deferred examples; they are not product navigation or current business capability. Profile no longer calls them. The [independent Notes application](../../examples/mosaic-notes/README.md) demonstrates its own persistent data, public Zone and delegated administration. The embed-only [protocol example](../../examples/mosaic-service/README.md) is an in-memory backend and does not prove independent app persistence.

## Verify

`pnpm --filter @mosaic-base/portal exec jest --config jest.config.cjs --runInBand` and `pnpm --filter @mosaic-base/portal build` check application behavior and build. `pnpm --filter @mosaic-base/portal check:doc-examples` compiles all displayed TypeScript snippets and runs applicable public reads against local Core. `pnpm --filter @mosaic-base/portal test:documentation` checks the actual bilingual documentation, navigation, search, SSR/CSR, viewport and theme; pass another Portal origin after the script command for a production process. `test:locale-navigation` checks the existing home/blog language flows.

For offline snippet verification after building the SDKs, run `pnpm --filter @mosaic-base/portal check:doc-examples --compile-only`; this compiles the displayed examples while Core is stopped.

Broader write scenarios are owned by the [admin acceptance runner](../mosaic-admin/scripts/foundation-acceptance.mjs), using isolated temporary Core/data for content, site, i18n and auth phases. Do not point acceptance writes at an existing site.
