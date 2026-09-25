# Tasks

## 1. Contract module and Provider Catalog

- [x] 1.1 Create the monorepo onboarding contract/module with Catalog manifest, field schemas, discovery/plan/verify types, capability declarations and a shared conformance suite; verify a mock adapter passes contract tests
- [x] 1.2 Add deployment-time adapter registration and allowlist checks with contract-version compatibility and duplicate provider-kind rejection; verify npm names, remote code URLs and runtime installation requests are rejected
- [x] 1.3 Register Auth0/OIDC and Supabase Catalog entries through the contract registry; verify unknown provider kinds cannot create an onboarding run
- [x] 1.4 Add provider-specific validation and normalization for Auth0 Tenant/Connection, Supabase Project URL/JWKS/audience, redirect URI and algorithm allowlist; verify invalid issuer, secret-in-public-config and mismatched fields fail closed

## 2. Integration and onboarding persistence

- [x] 2.1 Add TypeORM entities for provider integrations, onboarding runs, immutable plan versions and discovery/sync state; verify SQLite schema creation and MySQL migration generation/review
- [x] 2.2 Add optional Integration linkage and configuration fingerprint fields to Auth Connection while preserving legacy/manual connections; verify existing connections load unchanged
- [x] 2.3 Implement onboarding state transitions, expiry, actor ownership, idempotency keys and optimistic plan-version confirmation; verify replayed, expired and cancelled runs cannot apply

## 3. Manual onboarding flow

- [x] 3.1 Add API endpoints to list Catalog entries, create a manual onboarding run, validate fields, preview a plan and confirm/apply it; verify no Connection or Credential is written before confirmation
- [x] 3.2 Implement manual apply that writes runtime Credential only when the Provider schema declares one, creates/reuses Connection and optionally binds the selected Realm; verify Supabase manual mode creates no runtime Secret
- [x] 3.3 Implement Provider-specific post-apply verification and safe status/error persistence; verify failed verification leaves the Connection disabled and never returns secret material

## 4. Managed discovery flow

- [x] 4.1 Implement provisioning credential intake through write-only Credential Store with provider-specific minimum-scope metadata and rotation/revocation audit; verify credentials are never returned in API responses or logs
- [x] 4.2 Implement Auth0 discovery for Tenant Applications and upstream Connections and Supabase discovery for Project URL, Publishable Key, JWKS and Auth configuration; verify discovery returns redacted snapshots only
- [x] 4.3 Generate deterministic, versioned plans from discovery snapshots, including resource actions, public browser configuration, requested external writes and conflict warnings; verify stale snapshots require rediscovery
- [x] 4.4 Apply confirmed managed plans idempotently and support multiple generated Connections per Integration; verify Supabase managed plans can be confirmed into a Connection while Auth0 plans correctly require a runtime Application Secret before apply

## 5. Admin Console guided UX

- [x] 5.1 Replace the primary raw Credential/Connection flow with a Provider Catalog onboarding entry point offering Manual and Managed modes while retaining raw forms as Advanced mode
- [x] 5.2 Build provider-specific manual forms and secret inputs with semantic labels, contextual help, redaction and field-level validation; verify Supabase does not render a runtime Secret field
- [x] 5.3 Build managed discovery progress, plan preview, permission impact, conflict resolution and explicit confirmation screens; verify external write actions require a separate confirmation
- [x] 5.4 Add Integration/Onboarding status, last discovery/verification, fingerprint drift and safe failure summaries to the Auth Console; verify ordinary administrators cannot access super-admin operations

## 6. SDK, runtime and lifecycle integration

- [x] 6.1 Emit the generated Realm/Connection public browser configuration for host applications without exposing provisioning or runtime secrets; verify existing client SDK Auth0/Supabase flows continue unchanged
- [x] 6.2 Add manual rediscovery/reverification and safe reconciliation endpoints; verify an unavailable webhook does not disable a previously verified login Connection
- [x] 6.3 Add audit events for discovery, plan confirmation, apply, verification, rotation, cancellation and revocation; verify payloads contain references and summaries but no secret/token values

## 7. Verification and documentation

- [x] 7.1 Add API unit/property tests for schema validation, secret separation, plan idempotency, stale confirmation, conflict handling and rollback behavior
- [ ] 7.2 Add browser E2E covering Auth0 and Supabase manual onboarding, managed preview/confirm, generated Connection login and Connection revocation using the existing isolated SQLite/Memory harness
- [x] 7.3 Add provider onboarding documentation, operator credential scope guidance, manual field reference, reset/rollback procedure and third-party Provider Catalog extension guide; verify examples contain no real secrets
- [x] 7.4 Run full Auth suite, API/UI/Portal builds, OpenSpec strict validation and `git diff --check`; verify existing Auth0/Supabase real-provider E2E remains green

## 8. Extension boundary and optional package extraction

- [x] 8.1 Keep Auth0/Supabase adapters as clearly isolated monorepo modules with no API-internal imports beyond the contract boundary; verify module-level tests and allowlist registration
- [x] 8.2 Document the trigger and procedure for extracting a stable adapter into an independently published package, including semver, compatibility, allowlist registration, conformance tests and rollback
- [x] 8.3 No concrete cross-repo consumer exists yet; record extraction as deferred and keep the adapters as monorepo modules rather than creating premature publish infrastructure

## 9. Connection lifecycle and operator experience

- [x] 9.1 Add `resourceKind`, archive metadata and versioned migration to Auth Connection; verify legacy Connections remain standard and E2E provisioning explicitly creates test resources
- [x] 9.2 Implement archive/restore control-plane operations: archive revokes session and disables bindings, restore remains disabled, and referenced Connections cannot be hard deleted; verify lifecycle service tests
- [x] 9.3 Separate standard, test and archived Connection lists in Auth Console; provide archive/restore actions and move raw controls under “维护与迁移”; verify archived/test resources do not appear as normal login options
- [x] 9.4 Replace the transitional legacy default keys with canonical `default-client`, `default-client-users` and `username-password`; add MySQL/SQLite migration and bounded old-key/session compatibility
- [x] 9.5 Make `username-password` an optional built-in Provider: no mandatory clean-install binding, Catalog enablement, endpoint gating, actual-Connection session issuance and safe disable/archive behavior
- [x] 9.6 Update SDK/Portal defaults, E2E scripts, Auth Console copy, documentation and migration/compatibility tests; verify existing external Provider flows remain unchanged
- [x] 9.7 Add provider-aware in-place Connection editing: validated public-config replacement, optional write-only Credential rotation, audit metadata and an Auth Console edit drawer; verify key/driver/binding stability and secret non-disclosure
