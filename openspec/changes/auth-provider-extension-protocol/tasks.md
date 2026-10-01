# Tasks

## 1. Contract and Registry

- [x] 1.1 Add versioned Provider Extension types for Config, Management, Probe, Method Directory and Management Grant; verify TypeScript build and sensitive-field guards.
- [x] 1.2 Add the deployment-time Provider Extension Registry, validate capability declarations and preserve the existing Runtime Driver conformance suite.

## 2. Management and Probe Runtime

- [ ] 2.1 Implement generic management authorization state handling with one-time state/PKCE, encrypted Credential Store references, refresh/revoke status and audit; verify replay, expiry and scope failure scenarios.
- [x] 2.2 Implement the generic Probe Adapter execution path and readiness result merge; verify ready/disabled/unknown/stale states and that Probe never creates sessions or user accounts.
- [ ] 2.3 Refactor Management Discovery to consume the generic adapter and plan executor; remove Provider-specific apply branching and verify partial discovery never deletes prior facts.

## 3. Provider Integrations

- [ ] 3.1 Implement Supabase OAuth Connect, Project selection, Auth Config discovery and optional Publishable Key retrieval; verify OAuth callback, refresh, revoked grant and minimum scopes.
- [x] 3.2 Implement Supabase runtime settings Probe using Project URL + Publishable Key; verify provider flags, redaction and fallback when the endpoint is unavailable.
- [ ] 3.3 Refactor Auth0 discovery behind the Management Adapter with M2M Client Credentials and dedicated Connection-Client assignment reads; verify pagination, scope failure and tenant scope immutability.

## 4. Admin and Acceptance

- [ ] 4.1 Update the admin source wizard to prefer OAuth Connect, show Probe/Management/Runtime/Published states separately, and keep PAT/manual configuration as an advanced fallback.
- [ ] 4.2 Add Provider Extension conformance fixtures for Supabase, Auth0, Better Auth and a mock third-party extension; verify SQLite/MySQL tests and runtime builds.
- [ ] 4.3 Run real Supabase OAuth/Probe and Auth0 M2M acceptance with injected credentials, update architecture/spec records, and archive this change after all tasks pass.
