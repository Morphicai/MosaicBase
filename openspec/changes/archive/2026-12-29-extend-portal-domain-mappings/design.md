# Design: PortalDomainMappings Hardening & Controlled OIDC Actor Read

## Context

`PortalDomainMappings` (`op_sys_portal_domain_revision`) is the canonical multi-domain control plane on `main`. Converging anonymous public caching, controlled OIDC identity handoff, subdomain-only apps, controlled mapped-domain `publicApis`, and narrow protocol delegations onto `PortalDomainMappings` eliminates competing host-scope layers and keeps a single auditable routing source of truth.

## Decisions

### 1. Generic Controlled OIDC Actor Read (No Hardcoded Business Names)
- **Problem**: Downstream first-party apps integrated with an upstream OIDC IdP via Mosaic `generic-oidc` sometimes need to verify the external `(issuer, subject)` of the active Mosaic session without receiving external IdP tokens in the browser.
- **Decision**:
  - Persist `verifiedOidcActor: { issuer, subject }` exclusively inside server-side `AuthSessionEntity.metadata` when `connection.driverKey === "generic-oidc"` and `authMethod === "generic-oidc"`.
  - Preserve `verifiedOidcActor` alongside `existingCenter` (`centerId`) during `rotateRefreshToken()`. Keep `issueFor()` parameter 9 as `existingCenter?: string | null` (for `SiteLoginService`) and append `oidcActor?: VerifiedOidcActor` as parameter 10.
  - Expose `POST /api/auth/internal-oidc-actor` guarded by:
    1. `@ServiceAuth()` + `@RequireGrant("auth:oidc-actor:read")` + `@UseGuards(ServiceGrantGuard)` where `"auth:oidc-actor:read"` is in `EXPLICIT_ONLY_GRANTS` (never auto-granted to `first-party`).
    2. `x-mosaic-audience === "mosaic-internal"`.
    3. Fail-closed `MOSAIC_OIDC_ACTOR_BINDINGS` JSON allowlist (`[{ serviceKey, realmKey, connectionKey, issuer }]`). Any malformed JSON, unknown property, invalid identifier, duplicate `(serviceKey, realmKey, connectionKey)`, or non-HTTPS issuer in production clears the entire allowlist to `[]`.
    4. Strict request payload keys (`token`, `realmKey`, `connectionKey`, `issuer`). When a service has multiple bindings, all three selector keys are mandatory; when a service has exactly one binding, omitting selectors binds to that single rule and falls back to `request.cookies.clientAccessToken`.
    5. `readVerifiedOidcActor()` re-verifies the access token via `verifyAccessToken()` / `verifyStrict()` (including session and center-session revocation), active non-archived `generic-oidc` connection + enabled realm binding, exact issuer match, and caps `expiresAt` to `min(session.expiresAt, jwt.exp, now + 30s)`.

### 2. Mapped-Domain Cookie & Credential Isolation
- **Anonymous requests**: `anonymousPortalRequest(req, allowLocaleCookie)` strips `Authorization`, `Proxy-Authorization`, and all incoming `x-mosaic-*` headers except `x-mosaic-client-ip`. Cookie forwarding is restricted to a single unambiguous `mosaic_locale` cookie only when the domain enables `"locale"` and the target is not an asset mount (and on `core` routes, only `/api/public/locale` and `/api/i18n/portal`); whenever locale cookies are disallowed, `Accept-Language` is stripped as well.
- **Anonymous responses**: Both HTTP (`onProxyRes`) and WebSocket upgrade (`proxyUpgrade`) drop all upstream `Set-Cookie` headers whenever `route.anonymous` is true. Platform-initiated site-login renewals written directly to Express `res` (`sites.page`) are unaffected.
- **Non-anonymous mapped responses** (e.g., `sites.authorizeApi` protected operations): Keep existing platform cookie denylist and additionally reject any `Set-Cookie` containing a `Domain=` attribute (`/;\s*domain\s*=/i`) to prevent subdomain cookie tossing across sibling hosts.

### 3. Opt-in WebSocket Upgrade & CSWSH Defense
- Mapped domains reject HTTP `Upgrade` requests with `403 Forbidden` unless the published revision explicitly includes `"upgrade"` in `capabilities` (and only on non-asset `zone`/`site` routes, never `publicApi`, asset mounts, or `/socket.io/`).
- When `"upgrade"` is enabled, Core validates the `Origin` header strictly against the trusted mapped `origin` (RFC 6454 exact origin; no trailing slash, trailing DNS dot, or whitespace):
  - Duplicate `Origin` headers or mismatched `Origin` -> `403 Forbidden`.
  - Missing `Origin` on `https://` mapped hosts -> `403 Forbidden`.
  - `@mosaic-base/portal` already preserves `Origin` on `proxyUpgrade` when `routing` is set.

### 4. Opt-in Public Caching with Host & Locale Isolation
- Mapped domains continue to default to `Cache-Control: private, no-store` (with `CDN-Cache-Control` and `Surrogate-Control` stripped) unless `"cache"` is explicitly enabled in `capabilities`.
- Even with `"cache"` enabled, public caching is allowed **only** when ALL conditions hold:
  1. Request method is `GET` or `HEAD`.
  2. Route is eligible (`!hasIdentity || mount.kind === "asset"` for `zone`, `!hasIdentity` for `site`, non-locale read for `core`, never `publicApi` or `authorizeApi`).
  3. No cookie was forwarded to upstream (`!req.headers.cookie`, so pages carrying `mosaic_locale` fall back to `private, no-store`, while asset mounts strip cookies and stay cacheable).
  4. Response status is in `{200, 301, 304, 308}`.
  5. Neither upstream (`proxyRes.headers["set-cookie"]`) nor Core (`res.getHeader("set-cookie")`) emitted `Set-Cookie`.
  6. Upstream `Cache-Control` passes a quote-aware RFC 9111 parser containing a valueless `public` directive and no `private` or `no-store` directive.
- When all conditions hold, both Core Gateway (including `mapped.kind === "core"` via `writeHead`) and `@mosaic-base/portal` preserve public cache headers and ensure `Vary` contains `Host` (plus `Accept-Language` whenever locale negotiation is enabled on that route, preserving `*` if present). Otherwise, Core and Portal force `Cache-Control: private, no-store` and strip `CDN-Cache-Control`, `Surrogate-Control`, `Fastly-Cache-Control`, and `*-CDN-Cache-Control` headers.

### 5. Static Path Segments, `sharedSiteAssets` Override, and `mapped-only` Visibility
- **Static segments**: `parseRoutePattern` accepts lowercase static segments containing `.` / `_` (max 64 chars, at least one `[a-z0-9]`, forbidding leading `.`, trailing `.`, and `..`) while `assetCompanionOf` only synthesizes `-static` companions for plain namespace slugs (`/^[a-z][a-z0-9-]{0,49}$/`). Shell-reserved prefixes (`/_mosaic`, `/socket.io`, `/.well-known/*`) remain blocked by `matchShellReservedRoute`.
- **Exact mounts & `sharedSiteAssets`**: `PortalMount` adds optional `exact?: boolean` (exact path `pattern` without `/*`, disallowed on `defaultApp`, `preferred`, `preservePath`, `companion`, and prefix alias targets). `PortalDomainConfiguration` adds optional `sharedSiteAssets?: boolean` (default `true`): explicit mounts always take precedence over `sharedSiteAssets`, and setting `sharedSiteAssets: false` disables default-site brand asset hijacking for the host while keeping `"site"` APIs usable.
- **`mapped-only` zones**: `ServiceRegistryEntity` adds `portal_visibility` (`"primary" | "mapped-only"`, default `"primary"`, 3-dialect migration `ServiceRegistryPortalVisibility1798800000000`). `zoneRoutes()` and `matchZonePage()` exclude `"mapped-only"` zones so they never enter `/api/public/zone-routes`, primary Gateway dispatch, primary navigation, primary aliases, or `preferred` mounts, while `portalZone()` and `portalDirectory().zones` continue resolving them for explicitly approved mapped-domain mounts.

### 6. Controlled Mapped-Domain `publicApis`
- `PortalDomainConfiguration` supports optional `publicApis: [{ scope, path, methods }]` validated fail-closed:
  - `scope` must pass single-source `isGatewayScope` (blocking all platform/reserved scopes) and resolve to an enabled `publicApi` gateway target when the domain is enabled.
  - `path` uses a strict API pattern parser supporting static segments, `:param`, and trailing `*`, rejecting duplicates by `(scope, shape)` and rejecting unknown object properties.
  - `methods` must be a non-empty subset of `GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`.
- Runtime dispatch keeps `SiteLoginService.authorizeApi` first so `publicApis` can never bypass protected `identity.api` operations. Matched `publicApis` routes cross-check `route.scope === choice.scope` in `GatewayService.resolvePortal` and remain strictly anonymous (`anonymous: true`, `allowLocaleCookie: false`, `allowUpgrade: false`, `publicCache: false`, stripping credentials/cookies/upstream `Set-Cookie`, forcing `Cache-Control: private, no-store`).
- `inspectSiteIdentity` verifies every `publicApis` rule resolves to a first-party enabled owner & target and binds them into `identity.binding`.

### 7. Narrow Reserved Protocol Delegation
- `PortalDomainConfiguration` supports optional `protocolDelegations`, restricted to a hardcoded platform allowlist (`[{ method: "GET", path: "/oauth/consent" }]`; `"GET"` also accepts `"HEAD"`), contract-bound (`contract = zone.contract`) to an enabled page zone.
- `targetPath` defaults to `<zoneStaticPrefix>/oauth/consent` (or `/oauth/consent` for `/*` zones) and optional overrides must be non-reserved static paths matching `zone.pattern`.
- Delegated responses bypass `sites.page` renewals, remain anonymous and uncached (`Cache-Control: private, no-store`, `allowUpgrade: false`), strip upstream `Set-Cookie`, and restrict same-origin `Location` redirects to live page mounts of the same `(zoneKey, contract)` on the mapped host (external `https://` redirects pass; reserved/cross-zone redirects return `502`).
- Primary-domain `/oauth/*` handling and all non-allowlisted reserved paths remain untouched and fail closed (`404` on mapped hosts). `inspectSiteIdentity` verifies first-party trust and binds `protocolDelegations` into `identity.binding`.

## Risks / Trade-offs

- Existing mapped domains that previously relied on implicit WebSocket upgrades must explicitly add `"upgrade"` to their published `capabilities`. This is an intentional fail-closed security improvement.
- `MOSAIC_OIDC_ACTOR_BINDINGS` is fail-closed across the whole env var if any single entry is malformed or duplicated; operators must validate JSON before updating env configuration.
