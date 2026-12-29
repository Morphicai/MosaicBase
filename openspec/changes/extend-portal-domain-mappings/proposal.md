# Change: Extend PortalDomainMappings and Controlled OIDC Actor Read

## Why

Multi-domain delivery must converge on a single control plane (`PortalDomainMappings` / `op_sys_portal_domain_revision`) instead of maintaining parallel host-scope layers (`portal_site_key` or environment-variable zone upstream maps). Before moving multi-domain production traffic (such as `morphix.app` and `chat.morphix.app`) onto `PortalDomainMappings`, two sets of gaps must be closed:

1. **Phase 1 (Security & Generic Identity Hardening — implemented in this change)**:
   - Mapped domains currently force `Cache-Control: private, no-store` on all responses while allowing WebSocket upgrades on any mapped proxy route without explicit opt-in or `Origin` validation, and without explicitly stripping anonymous upstream `Set-Cookie` headers or blocking `Domain=` cookie tossing.
   - Downstream first-party services authenticating users via `generic-oidc` need a generic, strictly allowlisted way to read the verified external `(issuer, subject)` bound to an active platform session without embedding business-specific service/realm names or leaking external provider tokens into browser JWTs.
2. **Phase 2 (Production Multi-Domain Cutover Readiness — tracked for follow-up)**:
   - Static file paths containing `.` / `_` (such as `/_next/static/*` or root asset files) and `sharedSiteAssets` override semantics, plus mapped-only zone visibility so dedicated subdomain apps do not accidentally register into primary-domain navigation.
   - Controlled mapped-domain `publicApi` rules beyond read-only exact-path `publicReads` where needed.
   - Reserved protocol delegation (such as `GET /oauth/consent`) for mapped domains that participate in platform OAuth flows.
   - Environment cutover replacing temporary Seoul Dev hot-patches (`MOSAIC_MCP_ZONE_UPSTREAMS` / custom core image) with converged `PortalDomainMappings` revisions.

## What Changes

### Phase 1 (Implemented)
- **Controlled Generic OIDC Actor Read**:
  - Add explicit-only grant `auth:oidc-actor:read` (`EXPLICIT_ONLY_GRANTS`, excluded from `first-party` defaults).
  - Persist `verifiedOidcActor: { issuer, subject }` in server-side `AuthSessionEntity.metadata` only for `generic-oidc` sessions, preserve it alongside `centerId` during `rotateRefreshToken()`, and never expose it in browser JWT claims or `verifyAccessToken()`.
  - Add `ClientSessionService.readVerifiedOidcActor(token, { realmKey, connectionKey, issuer })` enforcing active session + center-session revocation checks, active non-archived `generic-oidc` connection & realm binding, issuer equality, and a `<= 30s` receipt `expiresAt` cap.
  - Add generic `POST /api/auth/internal-oidc-actor` (`OidcActorController`) guarded by `@ServiceAuth()`, `@RequireGrant("auth:oidc-actor:read")`, `ServiceGrantGuard`, `x-mosaic-audience === "mosaic-internal"`, strict request body keys, and fail-closed `MOSAIC_OIDC_ACTOR_BINDINGS` JSON allowlist.
- **PortalDomainMappings P0 Security & Caching Hardening**:
  - Extend `portalCapabilities` with opt-in `"cache"` and `"upgrade"` capabilities and surface checkboxes in `PortalDomainsManager`.
  - Strip `Authorization`, `Proxy-Authorization`, and client-supplied `x-mosaic-*` headers (except `x-mosaic-client-ip`) on anonymous mapped requests; strip `mosaic_locale` cookie on asset mounts and when `"locale"` capability is disabled.
  - Strip all upstream `Set-Cookie` headers on anonymous mapped HTTP and WebSocket upgrade responses; block `Domain=` cookie tossing (`; domain=...`) on non-anonymous mapped responses.
  - Require explicit `"upgrade"` capability on mapped WebSocket upgrades and enforce strict `Origin` matching (reject mismatched `Origin` with `403`, and reject missing `Origin` on `https://` mapped hosts with `403`).
  - Preserve upstream public `Cache-Control`, `CDN-Cache-Control`, and `Surrogate-Control` with `Vary: Host` across Core Gateway and `@mosaic-base/portal` **only** when `"cache"` is opted in, the request is `GET`/`HEAD` without forwarded cookies (protecting localized pages), the route is not identity-bound (except asset mounts), status is `200`/`301`/`304`/`308`, no `Set-Cookie` was emitted, and upstream explicitly sends `public` without `private`/`no-store`.

### Phase 2 (Tracked in `tasks.md` 2.1–2.4)
- Support `.` / `_` static path segments, `sharedSiteAssets` override semantics, and mapped-only zone visibility.
- Design and implement controlled mapped-domain `publicApi` rules.
- Design and implement reserved protocol delegation (e.g. `GET /oauth/consent`).
- Execute Dev/production cutover off temporary hot-patches onto `PortalDomainMappings`.

## Impact

- Affected specs: `c-end-page-namespace`, `client-session-management`
- Affected packages: `@mosaic-base/core`, `@mosaic-base/portal`, `@mosaic-base/admin`
- Non-breaking for existing mapped domains: `"cache"` and `"upgrade"` are opt-in; existing mapped domains keep `Cache-Control: private, no-store` by default and must opt into `"upgrade"` if WebSocket upgrades are required.
