# Infrastructure and support boundaries

This page describes the combinations that currently run and where the source entry points are.
Install steps are in [SELF_HOSTING](SELF_HOSTING.md), target capabilities in
[PLATFORM_CAPABILITY_REQUIREMENTS](PLATFORM_CAPABILITY_REQUIREMENTS.md) (Chinese), and the
implementation status in the [overall status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese).

## Default running combinations

| Capability | Default CMS production combination | Local development and optional combinations | Source entry point |
| --- | --- | --- | --- |
| Platform data | `mosaic_platform` on PostgreSQL 15, managed by TypeORM | Platform schema (TypeORM) supports SQLite, MySQL and PostgreSQL as user-selectable databases; source mode uses SQLite by default, MySQL via `pnpm dev:core:mysql`, or the full stack against PostgreSQL with `pnpm dev:cms --postgres` | [database config factory](../packages/database-config/src/database-config.factory.ts) |
| Content and media metadata | `mosaic_content` on the same PostgreSQL instance, with a separate login | Payload SQLite is available for isolated experiments | [Core content engine](../packages/core/src/system/content-engine/content-engine.service.ts) |
| Object storage | `local`, media volume, originals and thumbnails really written to disk | Optional RustFS, R2, Supabase S3, AWS S3, TOS and Aliyun OSS; cloud acceptance is separate. Memory does not persist | [storage support boundary](STORAGE.md), [local storage](../packages/core/src/system/oss/local-storage.service.ts) |
| Cache and auth state | Ordinary cache in memory, auth state in the platform database | Redis can be selected explicitly; an auth-state failure rejects requests and never degrades to memory | [CACHE](CACHE.md), [cache factory](../packages/core/src/system/cache/cache.factory.ts) |
| Identity and permissions | Core keeps platform accounts, sessions and authorization | External auth providers supply assertions; they never replace the platform's permission decision | [AUTH_ARCHITECTURE](AUTH_ARCHITECTURE.md) |
| Application routing | Portal/Admin → Core Gateway → registered applications | Zone pages and the controlled admin iframe; the full module loader is not complete | [Gateway](GATEWAY_SCOPE_ROUTING.md), [application onboarding](APPLICATIONS.md) |
| Application data | Each application's own database and migrations | Notes is a standalone SQLite reference; it never reads platform tables directly | [Notes](../examples/mosaic-notes/README.md) |

[CMS Compose](../docker-compose.cms.yml) starts Core, Portal, Default Site, Admin and private
PostgreSQL. The [external PostgreSQL override](../docker-compose.external-postgres.yml) uses the same
application images against an operator-provisioned instance.

The full MySQL migration path runs: schema differences between entities and migrations were closed
by a single convergence migration, fresh and incremental databases both report `schema:log` as
"up to date", and CI is green — evidence in the
[open-source readiness archive](../openspec/changes/archive/2026-10-21-public-build-open-source-readiness/tasks.md).
That check applies to the TypeORM platform schema. Complete content mode uses PostgreSQL.

**Supported platform databases:** SQLite, MySQL and PostgreSQL are all user-selectable platform-schema
databases (a deliberate decision — PostgreSQL is only the built-in default, never the sole option).
The three-dialect migration discipline is maintained for every platform migration. Two gaps remain
before claiming full production parity for the non-default databases: the complete Payload content
mode is PostgreSQL-only, and MySQL carries known schema-drift caveats in some modules plus no
end-to-end production-chain acceptance (install / Setup / media / backup-restore / container-rebuild,
which today is only verified on PostgreSQL). These gaps are tracked as open work.

## Data and configuration lifecycle

Core runs TypeORM platform migrations and versioned PostgreSQL content migrations before listening.
Applications maintain their own migrations; platform migrations never write business tables for
them. A failed database connection is never a reason to switch to SQLite — the configuration
factory picks SQLite only when no external database is configured.

Local development configuration, databases, media and identity secrets never enter Git. Actual
paths and startup commands are in [ENVIRONMENT](ENVIRONMENT.md); container volumes and production
key requirements are in [SELF_HOSTING](SELF_HOSTING.md). Restarts and container rebuilds keep the
original secrets, especially the credential-encryption and identifier-lookup keys.

Keep both database dumps, media bytes and the original encryption keys to recover an installation
elsewhere. The [recovery procedure](SELF_HOSTING.md#persistence-stop-and-recovery) covers the paired dumps and
checks for credentials, permissions and media readback.

## Extending and verifying

- New applications integrate through the SDK/HTTP, the service catalog and the Gateway; they own
  their data and never depend on Core entities directly.
- A new database, cache or storage combination must be verified with real application startup,
  normal reads and writes, permission denials, failure handling and persistence — not just an
  inspected configuration object or an empty-database migration.
- Cloud authentication, email/SMS delivery, additional CPU platforms and multi-host deployments
  are accepted per real configuration.
- Production dependency risk is re-checked against the final image and the currently reachable
  path; a version's warning count or a historical acceptance is never a permanent conclusion.

Early research, phased implementation records and unexecuted proposals live in the
[infrastructure research notes](history/research/INFRASTRUCTURE_ABSTRACTION.md) and the
[legacy implementation plans](history/legacy-specs/README.md). They are design background, not the
current installation and support matrix.
