# Proposal

## Why

The platform has a TypeORM-based, engine-neutral system seed path, but Auth's
minimal legacy Realm topology is currently duplicated between a MySQL-specific
migration and a SQLite-only startup hook. That makes the initial Auth state
harder to audit, gives local and migrated databases different baselines, and
leaves the recorded seed revision and historical counts stale.

## What Changes

- Add a pure, versioned Auth bootstrap seed definition and execute it through
  the existing TypeORM seed workflow for a clean installation.
- Replace the SQLite-only Auth startup seed with the shared setup-time seed so
  all clean local installations follow the project seed boundary.
- Keep legacy external-account backfill in a migration: it transforms existing
  user data and is not clean-install seed data. Auth0/Supabase Connections,
  Credentials and all secrets remain administrator-provisioned and are never
  seeded.
- Make the existing migration consume the shared static Auth topology where it
  needs it for compatibility, rather than maintaining a second copy of those
  values.
- Correct the seed revision, update seed-governance documentation/baselines,
  and add direct coverage for the current seed inventory and Auth topology.

## Capabilities

### New Capabilities

- `seed-governance`: Engine-neutral, auditable bootstrap data rules for clean
  platform installations, including the Auth baseline and its boundary from
  data migrations and administrator-owned configuration.

### Modified Capabilities

<!-- None. Existing Auth runtime and administrator APIs keep their public behavior. -->

## Impact

- `optimus-api` seed definitions/runner, setup transaction and the Auth legacy
  migration/bootstrap path.
- SQLite local onboarding and clean MySQL installation behavior.
- Seed revision metadata, tests, and historical implementation-plan baselines.
