# Tasks

## 1. Safe Auth control-plane read model

- [x] 1.1 Add system-super-admin summary endpoints for Auth credentials, Connections, Realms and bindings; verify payloads never contain credential ciphertext or secret values.
- [x] 1.2 Add Auth0/Supabase public-config validation and recursive sensitive-field rejection; verify safe audience/JWKS fields are accepted while nested secrets are rejected.
- [x] 1.3 Expose local SQLite/Memory vs production persistence/cache readiness metadata; verify non-production SQLite reports development-only status.

## 2. Auth Console UI

- [x] 2.1 Add optimus-ui Auth API client and super-admin route/menu semantics; verify ordinary administrators cannot see or access the route.
- [x] 2.2 Implement Realm → Connection topology table with status, credential reference/version and enable/disable action; verify data refreshes after status changes.
- [x] 2.3 Implement write-only Credential, Auth0/Supabase Connection, Realm and binding forms; verify forms never prefill or render secret payloads.
- [x] 2.4 Add local-development readiness guidance and production requirement warnings; verify SQLite/Memory state is legible without offering an unsafe production fallback.

## 3. Verification

- [x] 3.1 Add API and UI tests for redaction, super-admin route access and form requests; verify optimus-api and optimus-ui test suites pass.
- [x] 3.2 Configure a live local Auth0/Supabase fixture through the Auth Console, then verify Provider begin/complete Cookie session flow with browser automation. Both real Providers now cover browser login, HttpOnly Cookie session, refresh/logout and administrator Connection revocation.
