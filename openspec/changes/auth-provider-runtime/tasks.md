# Tasks

## 1. Provider contract and orchestration

- [x] 1.1 Create `@optimus/auth-provider-contract` with begin/complete types and conformance suite; verify a mock Driver passes success, expiry and replay fixtures.
- [x] 1.2 Implement Provider Registry, allowlist resolution and transaction orchestration against core Realm/Connection APIs; verify an unregistered Driver cannot run.

## 2. OIDC/Auth0

- [x] 2.1 Implement Generic OIDC Discovery, JWKS caching, state, nonce and PKCE validation; verify invalid issuer/audience/nonce/redirect/code replay fail closed.
- [x] 2.2 Add Auth0 Connection preset and optional strict-audience SPA token exchange; verify ID tokens cannot be presented as platform business Bearer tokens.

## 3. Supabase

- [x] 3.1 Implement Supabase asymmetric JWKS exchange Driver; verify trusted issuer/key succeeds and bad key/issuer/audience/shared-secret configuration fails.
- [x] 3.2 Run OIDC and Supabase fixture E2E through identity directory and platform session issuance; verify no external token reaches L2.
- [x] 3.3 Expose realm-scoped begin, one-time completion and fixed OIDC callback endpoints; verify request input cannot select arbitrary Provider configuration and responses never return external/platform tokens.

## 4. Priority production closure

- [x] 4.1 Wire strict-audience Auth0 SPA access-token exchange through Runtime and HTTP completion.
- [x] 4.2 Cap platform sessions by external Provider expiry and reject replayed/revoked refresh sessions.
- [x] 4.3 Run real Auth0/Supabase tenant and browser E2E; both Provider flows verify browser login, HttpOnly Cookie session, refresh, logout and administrator Connection-revocation. Supabase uses its real ES256/P-256 JWKS and an E2E-only temporary confirmed user that is deleted after every run.
