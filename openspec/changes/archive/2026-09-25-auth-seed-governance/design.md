# Design

## Context

See proposal.md. The generic installation path already has a pure
`Seed_Definition` source and a TypeORM `SeedRunnerService`, but Auth's static
legacy topology is duplicated in a MySQL migration and in
`AuthLocalBootstrapService`. The latter executes during SQLite application
startup rather than in the setup transaction. The migration also contains a
separate, legitimate legacy-account backfill that must remain an upgrade step.

## Goals / Non-Goals

**Goals:**

- Give clean installations one TypeORM-managed source for the static Auth
  baseline and execute it with platform seed data.
- Retain migration-time support for installed databases and legacy identities
  without copying static topology literals.
- Make seed revision, documentation and direct tests represent the real
  inventory.

**Non-Goals:**

- Do not seed administrator accounts, Auth0/Supabase projects, any Provider
  credential, or externally asserted user identity.
- Do not add a new database provider or rewrite historical schema migrations.
- Do not turn bootstrap seeds into a general update mechanism for operator
  configuration; database migrations remain responsible for upgrade data.

## Decisions

### Define Auth topology as pure bootstrap data, then resolve database IDs at write time

Add a small pure Auth bootstrap definition alongside the existing seed
definitions. A TypeORM helper resolves the domain/connection/realm keys to
their generated IDs and creates the binding in order. This keeps the definition
reviewable without hard-coding generated IDs, while keeping all writes inside a
`QueryRunner` transaction.

The alternative—putting fixed numeric IDs into the generic row list—would make
clean installations fragile and create collisions with existing Auth data.

### Run the Auth topology from the project SeedRunner, not on SQLite startup

`SeedRunnerService` calls the Auth helper after generic system records. The
SQLite-only lifecycle service is removed, so a clean SQLite database receives
its baseline only when the setup transaction succeeds. The helper is idempotent
by stable keys and never overwrites an administrator-edited record.

The alternative—keeping the startup hook—would leave two timing and ownership
models and permit Auth rows to exist after a failed setup transaction.

### Reuse the same static helper in the legacy migration, but keep account backfill there

The Auth legacy migration invokes the TypeORM topology helper for static
domain/local-password/Realm records, then retains the migration-only disabled
legacy-external Connection and its mapping of existing account rows. A
fresh-install seed does not create that disabled compatibility Connection,
because it has no legacy records to protect.

The alternative—moving the account mapping into seeds—would make it run only
during installation and fail to update already installed deployments.

### Treat the seed revision as an installation-template revision

Export the revision with the seed definitions and have the installation record
read that value. It identifies which clean-install template was used; it does
not claim that existing installations are automatically upgraded. Later changes
to installed data require migrations.

## Risks / Trade-offs

- [Migration and setup both invoke static seeding] → stable-key idempotency
  makes either order safe, and tests cover a second execution.
- [A migration imports application seed code] → keep the definition/helper free
  of Nest DI, configuration and runtime side effects; only TypeORM's supplied
  `QueryRunner` is accepted.
- [Historical Kiro counts drift again] → direct inventory tests derive their
  assertions from the documented revision and CI retains fixture synchronization.

## Migration Plan

1. Add the pure Auth bootstrap definition and TypeORM helper.
2. Invoke it from `SeedRunnerService`; remove the SQLite startup hook.
3. Refactor the still-uncommitted legacy migration to use the static helper
   before performing its dynamic account backfill.
4. Update the seed revision and documents, then run SQLite setup and Auth
   topology tests. Existing databases that have already applied the migration
   retain their current compatibility records; no destructive action occurs.
