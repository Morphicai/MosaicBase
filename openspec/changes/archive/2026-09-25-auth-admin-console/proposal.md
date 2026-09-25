# Proposal

## Why

Auth0 and Supabase are now first-class Provider Runtime capabilities, but configuring them only
through Swagger/API prevents administrators from validating the intended Connection → Realm →
Provider flow themselves. A dedicated, write-only Auth control console makes the integration
operable without weakening secret boundaries.

## What Changes

- Add an Auth Console to `optimus-ui` for system administrators to create and inspect credentials,
  Connections, Realms and Realm bindings.
- Add safe read APIs for Connection/Realm/binding topology and credential metadata; secret payloads
  remain write-only.
- Provide guided Auth0 and Supabase configuration presets, including fixed issuer/JWKS/audience
  fields and a local SQLite + memory-cache development readiness indicator.
- Expose Connection enable/disable state and clearly communicate session revocation impact.

## Capabilities

### New Capabilities

- `auth-admin-console`: System-admin UI and safe read model for Auth credential, Connection,
  Realm and binding configuration.

### Modified Capabilities

- `admin-menu`: Register the Auth Console route with an authorization model consistent with its
  system-admin-only backend boundary.

## Impact

- `optimus-api` Auth control-plane query endpoints and DTOs.
- `optimus-ui` API client, route/menu registration, Auth console page and tests.
- Local development documentation for SQLite + in-memory Auth state; production requirements stay
  MySQL + Redis.
