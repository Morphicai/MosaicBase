# Design: PortalDomainMappings Hardening & Controlled OIDC Actor Read

## Context

`PortalDomainMappings` (`op_sys_portal_domain_revision`) is the canonical multi-domain control plane on `main`. Legacy branches introduced competing multi-domain abstractions (`portal_site_key` and `MOSAIC_MCP_ZONE_UPSTREAMS`) to cover anonymous public caching, controlled OIDC identity handoff, and subdomain-only apps. Converging on `PortalDomainMappings` eliminates dual routing truth while closing the concrete security gaps before Phase-2 production cutover.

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

### 5. Phase-2 Roadmap (Deferred until Cutover)
- **2.1 Static path & visibility extensions**: Allow safe `.` / `_` static path segments, explicit `sharedSiteAssets` override rules, and mapped-only zone registration visibility.
- **2.2 Controlled mapped `publicApi` rules**: Evaluate declarative method/path rules for mapped domains without relaxing `publicReads` or `siteIdentity` isolation.
- **2.3 Reserved protocol delegation**: Allow approved mapped domains to delegate selected reserved protocol paths (e.g. `GET /oauth/consent`) without weakening shell-reserved route guards.
- **2.4 Environment cutover**: Migrate Dev/production multi-domain routing off temporary hot-patches (`MOSAIC_MCP_ZONE_UPSTREAMS` / custom core container) onto converged `PortalDomainMappings` revisions.

## Risks / Trade-offs

- Existing mapped domains that previously relied on implicit WebSocket upgrades must explicitly add `"upgrade"` to their published `capabilities`. This is an intentional fail-closed security improvement.
- `MOSAIC_OIDC_ACTOR_BINDINGS` is fail-closed across the whole env var if any single entry is malformed or duplicated; operators must validate JSON before updating env configuration.
