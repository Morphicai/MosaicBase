# Tasks

## 1. Data and secret foundations

- [x] 1.1 Add Auth Realm, Identity Domain, Connection, External Identity, Session and Transaction entities with TypeORM migrations; verify clean MySQL migration and `schema:log` pass.
- [x] 1.2 Implement Secret Resolver/credentialRef with write-only management APIs, rotation audit and redaction tests; verify no secret appears in API responses or logs.
- [x] 1.3 Extend the existing `@optimus/cache-contract` with atomic state capabilities (`setIfAbsent`, consume-once, atomic increment and strict health), implement `IAuthStateStore` without importing Redis in Auth, and verify production configuration cannot silently fall back to memory when Auth state is unavailable.

## 2. Directory and sessions

- [x] 2.1 Implement external identity directory and user-driven linking; verify same-email identities never auto-merge and bound identities cannot be stolen.
- [x] 2.2 Seed a legacy local-password Realm/Connection, migrate existing external-account mappings and dual-read legacy tokens until expiry; verify existing register/login/refresh behavior remains compatible.
- [x] 2.3 Issue realm/audience/sid client sessions and revoke them on logout/Connection disable; verify a valid-signature revoked token returns 401.

## 3. Internal boundary

- [x] 3.1 Add service-identity-protected internal introspection with required grant and session validation; verify anonymous callers cannot query client identity.
- [x] 3.2 Migrate L2 server-sdk/guards to the internal endpoint and remove new usage of anonymous introspection; verify all L2 auth guard tests pass fail-closed.
- [x] 3.3 Add system-admin control-plane API authorization, audit and configuration validation; verify client input cannot select an unbound Connection and management APIs never return credentials.

## 4. Acceptance

- [x] 4.1 Run clean DB migration, core API tests, L2 guard tests and session revoke E2E; verify documented commands pass.
