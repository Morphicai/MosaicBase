# Infrastructure and support boundaries

This page describes the combinations that currently run and where the source entry points are.
Install steps are in [SELF_HOSTING](SELF_HOSTING.md), target capabilities in
[PLATFORM_CAPABILITY_REQUIREMENTS](PLATFORM_CAPABILITY_REQUIREMENTS.md) (Chinese), and the
implementation status in the [overall status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese).

## Default running combinations

| Capability | Default CMS production combination | Local development and optional combinations | Source entry point |
| --- | --- | --- | --- |
| Platform data | SQLite on a dedicated named volume | SQLite; MySQL requires explicit configuration, PostgreSQL is not in the current runtime support promise | [database config factory](../packages/database-config/src/database-config.factory.ts) |
| Object storage | `local`, media volume, originals and thumbnails really written to disk | Optional RustFS, R2, Supabase S3, AWS S3, TOS and Aliyun OSS; cloud acceptance is separate. Memory does not persist | [storage support boundary](STORAGE.md), [local storage](../packages/optimus-api/src/system/oss/local-storage.service.ts) |
| Cache and auth state | Ordinary cache in memory, auth state in the database, persisted with SQLite | Redis can be selected explicitly; an auth-state failure rejects requests and never degrades to memory | [CACHE](CACHE.md), [cache factory](../packages/optimus-api/src/system/cache/cache.factory.ts) |
| Identity and permissions | Core keeps platform accounts, sessions and authorization | External auth providers supply assertions; they never replace the platform's permission decision | [AUTH_ARCHITECTURE](AUTH_ARCHITECTURE.md) |
| Application routing | Portal/Admin → Core Gateway → registered applications | Zone pages and the controlled admin iframe; the full module loader is not complete | [Gateway](GATEWAY_SCOPE_ROUTING.md), [application onboarding](APPLICATIONS.md) |
| Application data | Each application's own database and migrations | Notes is a standalone SQLite reference; it never reads platform tables directly | [Notes](../examples/mosaic-notes/README.md) |

[CMS Compose](../docker-compose.cms.yml) is the default installation: Core, Portal and
mosaic-admin, no Redis. The legacy `optimus-ui` and the business-service
sources are not part of the current default install; the stale legacy production topology was
removed during configuration cleanup (Git history keeps the original). The platform actually tested today is Linux
arm64: a configuration factory supporting an engine or an image building successfully does not
mean that combination has passed application-level acceptance.

The full MySQL migration path runs: schema differences between entities and migrations were closed
by a single convergence migration, fresh and incremental databases both report `schema:log` as
"up to date", and CI is green — evidence in the
[open-source readiness archive](../openspec/changes/archive/2026-10-21-public-build-open-source-readiness/tasks.md).
Acceptance of the default SQLite/RustFS combination does not replace that MySQL schema check.

## Data and configuration lifecycle

Core runs normal TypeORM version migrations before listening, with `DB_SYNCHRONIZE=false`.
Applications maintain their own migrations; platform migrations never write business tables for
them. A failed database connection is never a reason to switch to SQLite — the configuration
factory picks SQLite only when no external database is configured.

Local development configuration, databases, media and identity secrets never enter Git. Actual
paths and startup commands are in [ENVIRONMENT](ENVIRONMENT.md); container volumes and production
key requirements are in [SELF_HOSTING](SELF_HOSTING.md). Restarts and container rebuilds keep the
original secrets, especially the credential-encryption and identifier-lookup keys.

Keeping the database and media volumes keeps data across container rebuilds — that is not
cross-instance recovery. Full backup/restore is still deferred: memory storage, a throwaway
acceptance database or local uploads are not a deliverable recovery story.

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
