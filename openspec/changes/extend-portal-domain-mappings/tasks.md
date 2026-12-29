# Tasks: Extend PortalDomainMappings and Controlled OIDC Actor Read

## Phase 1: Security Hardening & Generic OIDC Actor Read

- [x] 1.1 Add generalized `verifiedOidcActor` session metadata (`ClientSessionService`), explicit-only grant `auth:oidc-actor:read`, and fail-closed `POST /api/auth/internal-oidc-actor` (`OidcActorController`) with unit tests
- [x] 1.2 Harden `PortalDomainMappings` across Core Gateway, `@mosaic-base/portal`, and `PortalDomainsManager`: opt-in `"cache"` & `"upgrade"` capabilities, CSWSH `Origin` validation, anonymous `Set-Cookie` stripping, `Domain=` cookie tossing block, and `Vary: Host` + locale-cookie cache isolation
- [x] 1.3 Add unit & integration tests covering OIDC actor verification/allowlist, mapped cookie tossing/stripping, WebSocket `upgrade` opt-in + `Origin` validation, and mapped public cache passthrough across Core and Portal

## Phase 2: Multi-Domain Production Cutover Gaps

- [ ] 2.1 Support `.` / `_` static path segments, `sharedSiteAssets` override semantics, and mapped-only zone visibility so subdomain-only apps do not enter primary navigation
- [ ] 2.2 Add controlled mapped-domain `publicApi` routing rules beyond exact-path `publicReads` while keeping site-identity authorization boundaries intact
- [ ] 2.3 Support reserved protocol delegation (such as `GET /oauth/consent`) for explicitly approved mapped domains without weakening shell-reserved route protections
- [ ] 2.4 Cut over Dev and production multi-domain hosts (`morphix.app` / `chat.morphix.app`) onto converged `PortalDomainMappings` revisions and retire temporary `MOSAIC_MCP_ZONE_UPSTREAMS` hot-patches
