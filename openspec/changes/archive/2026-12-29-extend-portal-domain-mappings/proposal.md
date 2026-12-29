# Change: Extend PortalDomainMappings and Controlled OIDC Actor Read

## Why

Multi-domain delivery must converge on a single generic platform control plane (`PortalDomainMappings` / `op_sys_portal_domain_revision`) instead of maintaining parallel host-scope layers or environment-variable zone upstream maps. To support independent multi-domain applications cleanly across Mosaic Base without product-specific coupling, two sets of platform gaps must be closed:

1. **Phase 1 (Security & Generic Identity Hardening)**:
   - Mapped domains currently force `Cache-Control: private, no-store` on all responses while allowing WebSocket upgrades on any mapped proxy route without explicit opt-in or `Origin` validation, and without explicitly stripping anonymous upstream `Set-Cookie` headers or blocking `Domain=` cookie tossing.
   - Downstream first-party services authenticating users via `generic-oidc` need a generic, strictly allowlisted way to read the verified external `(issuer, subject)` bound to an active platform session without embedding business-specific service/realm names or leaking external provider tokens into browser JWTs.
2. **Phase 2 (Generic Multi-Domain Platform Extensions)**:
   - Static file/asset paths containing `.` / `_` (such as `/_next/static`, `/robots.txt`, `/favicon.ico`), exact mount matching, `sharedSiteAssets` override semantics, and `mapped-only` zone visibility so dedicated subdomain apps do not enter primary-domain dispatch or navigation.
   - Controlled mapped-domain `publicApi` rules (`publicApis`) supporting parameterized/prefix paths and explicit HTTP methods beyond exact-path `GET`/`HEAD` `publicReads`, while preserving anonymous isolation and `siteIdentity` authorization boundaries.
   - Narrow, explicitly allowlisted reserved protocol delegation (`protocolDelegations`, currently restricted to `GET`/`HEAD /oauth/consent`) for approved mapped domains without weakening `SHELL_RESERVED_ROUTES` protections or primary-domain OAuth endpoints.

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

### Phase 2 (Implemented)
- **`.` / `_` Static Segments, Exact Mounts, `sharedSiteAssets` Override, and `mapped-only` Visibility**:
  - Allow safe `.` and `_` characters inside static route segments (`@mosaic-base/common` `parseRoutePattern`) while strictly forbidding leading `.`, trailing `.`, `..`, bare `_`, and shell-reserved roots (`/_mosaic`, `/socket.io`, `/.well-known/*`).
  - Add optional `exact?: boolean` on `PortalMount` for single-file/exact mounts without wildcard sub-path capture, and optional `sharedSiteAssets?: boolean` (default `true`) on `PortalDomainConfiguration` so a domain with `"site"` capability can opt out of default-site brand asset interception globally or override individual asset paths via explicit mounts.
  - Add `portal_visibility` (`"primary" | "mapped-only"`, default `"primary"`) to `op_sys_service_registry` with a three-dialect migration, service-registry validation, and Admin UI controls. `mapped-only` zones are excluded from primary `listZoneRoutes()`, `matchZonePage()`, primary navigation, primary aliases, and `preferred` mounts, while remaining resolvable for explicitly approved mapped-domain mounts.
- **Controlled Mapped-Domain `publicApis`**:
  - Add admin-approved `publicApis: [{ scope, path, methods }]` on `PortalDomainConfiguration` supporting static, `:param`, and trailing `*` local paths under non-reserved enabled `publicApi` gateway scopes across explicit HTTP methods (`GET`, `HEAD`, `POST`, `PUT`, `PATCH`, `DELETE`).
  - Keep `sites.authorizeApi` first in dispatch order, enforce anonymous request/response isolation (`Authorization`/`Cookie`/`Accept-Language`/`x-mosaic-*`/`Set-Cookie` stripping, `Cache-Control: private, no-store`, no WebSocket upgrade), and bind `publicApis` (with first-party trust checks) into `inspectSiteIdentity`.
- **Narrow Reserved Protocol Delegation (`protocolDelegations`)**:
  - Add admin-approved `protocolDelegations` strictly constrained to a platform allowlist (initially `GET /oauth/consent`, also serving `HEAD`), contract-bound to an enabled page zone.
  - Keep delegated responses anonymous, uncached (`Cache-Control: private, no-store`), non-upgradeable, isolated from `sites.page` session renewals, validated for safe redirect targets, and bound into `inspectSiteIdentity`, while leaving primary-domain `/oauth/*` and all other reserved routes completely unchanged.

## Impact

- Affected specs: `c-end-page-namespace`, `client-session-management`
- Affected packages: `@mosaic-base/common`, `@mosaic-base/core`, `@mosaic-base/portal`, `@mosaic-base/admin`
- Non-breaking for existing mapped domains: `"cache"`, `"upgrade"`, `exact`, `sharedSiteAssets: false`, `publicApis`, `protocolDelegations`, and `portalVisibility: "mapped-only"` are opt-in and preserve existing defaults and `siteIdentity` binding hashes when unused.
