# Mosaic Base Portal reference application

Next.js reference app consuming the platform over HTTP/SDK, with application-owned pages and fixed navigation. It has no platform database connection or Core entity imports. Existing package and protocol names remain until the separate naming migration.

## Run

From the workspace root, build shared packages with `pnpm --filter @optimus/client-sdk build`, then run `mx-env run --no-global -- pnpm --filter optimus-next dev`. The page server defaults to port8086; Core defaults to8084 and must already be running. Use the existing protected project environment; never include secrets in commands or browser bundles.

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

The `src/services` and development-only business pages retain deferred examples; they are not product navigation or current business capability. Profile no longer calls them. The [independent Notes application](../../examples/mosaic-notes/README.md) demonstrates its own persistent data, public Zone and delegated administration. The embed-only [protocol example](../../examples/mosaic-service/README.md) is an in-memory backend and does not prove independent app persistence.

## Verify

`pnpm --filter optimus-next test -- --runInBand` and `pnpm --filter optimus-next build` check application behavior and build. Real browser scenarios are owned by the [admin acceptance runner](../mosaic-admin/scripts/foundation-acceptance.mjs), using isolated temporary Core/data for content, site, i18n and auth phases. Do not point acceptance writes at an existing site.
