# Multi-Window Coordination Note (Temporary — Remove on Close-Out)

Status: Active coordination note between `main` (`extend-portal-domain-mappings`) and the parallel worktree `mosaic-integration-plan` (branch `mosaic-integration-plan` / `docs` integration stream). Delete this file once the parallel branch merges `main`, migrates onto the converged contracts, and Phase 2 (`2.4`) closes out.

## Shared Dev Main-Branch Container Ownership

- `/opt/morphix-cms-dev` on `kr.in.nore.work` (`morphix-cms-dev-core-1`, `morphix-cms-dev-portal-1`, `morphix-cms-dev-admin-1`) is the shared Dev **main-branch** stack.
- Prior to this update, `morphix-cms-dev-core-1` ran an experimental hot-patch image (`mosaic-base/mosaic:tree-93f916ca255d-morphix-auth-publish-core`) built from the parallel `mosaic-integration-plan` worktree.
- Per user decision (2026-12-29), `main` may update the shared Dev main-branch containers directly; the parallel window should merge/rebase onto `main` and rebuild/resolve any remaining preview-specific code on top of `main`.

## Contract Convergence Mapping (For Parallel Window Rebase)

| Area | Superseded draft in parallel worktree | Converged contract on `main` |
| --- | --- | --- |
| Verified Generic OIDC actor read | `POST /api/manage/auth/self/morphix-preview-actor`, grant `auth:morphix-preview-subject`, hardcoded `morphix-preview-api` / `default-client`, env `MOSAIC_MORPHIX_PREVIEW_ISSUER` & `MOSAIC_MORPHIX_PREVIEW_CONNECTION_KEY` | `POST /api/auth/internal-oidc-actor`, explicit-only grant `auth:oidc-actor:read`, `x-mosaic-audience: mosaic-internal`, fail-closed env `MOSAIC_OIDC_ACTOR_BINDINGS='[{"serviceKey":"...","realmKey":"...","connectionKey":"...","issuer":"..."}]'` |
| Multi-domain host routing | `portal_site_key` migration (`PortalSiteScope`) and separate host-scope site binding helper | `PortalDomainMappings` (`op_sys_portal_domain_revision`) with opt-in `"cache"` & `"upgrade"` capabilities, CSWSH `Origin` checks, anonymous `Set-Cookie` / `Authorization` / `Accept-Language` stripping, `Domain=` cookie tossing block, and `Vary: Host` (`+ Accept-Language` when `"locale"` enabled) |
| Preview upstream inventory & MCP tools | `MOSAIC_MCP_ZONE_UPSTREAMS`, `preview-upstream-inventory.ts`, `service-zone-mcp.service.ts`, `auth_publish_morphix_oidc` (`auth-setup-mcp.service.ts`) | Not in `main` Phase 1; multi-domain cutover items (`./_` static paths & mapped-only visibility, controlled `publicApi`, reserved protocol delegation such as `/oauth/consent`, retiring `MOSAIC_MCP_ZONE_UPSTREAMS`) are tracked in `tasks.md` (`2.1`–`2.4`) |

## Action Checklist for the Parallel Window After Merging `main`

1. Merge `origin/main` into the parallel branch and drop superseded draft modules (the hardcoded Morphix preview actor controller, `PortalSiteScope` migration, and host-scope site binding helper) in favor of `main`'s converged `OidcActorController` and `PortalDomainMappings`.
2. Update the preview API caller to invoke `POST /api/auth/internal-oidc-actor` with grant `auth:oidc-actor:read`, `x-mosaic-audience: mosaic-internal`, and configure `MOSAIC_OIDC_ACTOR_BINDINGS` (canonical HTTPS issuer without trailing slash).
3. If `/workspace-preview`, `/marketing`, or `auth_publish_morphix_oidc` are still required on shared Dev before Phase 2 (`2.1`–`2.4`) completes, rebase only those delta modules onto `main` and rebuild rather than reintroducing `portal_site_key` or `morphix-preview-actor`.
4. Remove this file (`coordination.md`) when convergence and Dev cutover (`2.4`) are closed out.
