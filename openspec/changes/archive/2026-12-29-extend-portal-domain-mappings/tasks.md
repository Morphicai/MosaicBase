# Tasks: Extend PortalDomainMappings and Controlled OIDC Actor Read

## Phase 1: Security Hardening & Generic OIDC Actor Read

- [x] 1.1 Add generalized `verifiedOidcActor` session metadata (`ClientSessionService`), explicit-only grant `auth:oidc-actor:read`, and fail-closed `POST /api/auth/internal-oidc-actor` (`OidcActorController`) with unit tests
- [x] 1.2 Harden `PortalDomainMappings` across Core Gateway, `@mosaic-base/portal`, and `PortalDomainsManager`: opt-in `"cache"` & `"upgrade"` capabilities, CSWSH `Origin` validation, anonymous `Set-Cookie` stripping, `Domain=` cookie tossing block, and `Vary: Host` + locale-cookie cache isolation
- [x] 1.3 Add unit & integration tests covering OIDC actor verification/allowlist, mapped cookie tossing/stripping, WebSocket `upgrade` opt-in + `Origin` validation, and mapped public cache passthrough across Core and Portal

## Phase 2: Generic Multi-Domain Platform Capabilities

- [x] 2.1 Support `.` / `_` static path segments, exact mounts, `sharedSiteAssets` override semantics, and `mapped-only` zone visibility (`portal_visibility` migration + ServiceRegistry + Admin UI) so subdomain-only apps do not enter primary dispatch or navigation
- [x] 2.2 Add controlled mapped-domain `publicApis` routing rules beyond exact-path `publicReads` while keeping site-identity authorization boundaries and anonymous credential isolation intact
- [x] 2.3 Support narrow reserved protocol delegation (`GET`/`HEAD /oauth/consent`) for explicitly approved mapped domains without weakening shell-reserved route protections or primary-domain OAuth endpoints
