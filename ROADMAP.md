# Mosaic Base Roadmap

## Goals and scope

The platform serves extensible business domains through the admin console and the public site entry,
with unified authentication, permissions, a service catalog, the Gateway and shared foundation
capabilities. Current structure: [Architecture](ARCHITECTURE.md); behavior contracts:
[specifications](openspec/specs); execution scope: [Tasks](TASKS.md). This file does not track
commits, test counts or temporary branch state.

## Current baseline

- **L0** — the mosaic-admin console, the standalone Shell/MF host, the reference site and the
  server-side-only Portal, plus shared site configuration and published content. The console uses
  the in-app official shadcn components with a bilingual Chinese/English UI; embed and Zone
  integration are implemented.
- **L1** — platform API, admin authentication, C-site broker/RCAM/session, permissions, service
  catalog and Gateway. Auth SDK and Auth UI ship as separate packages; domain runtime SDKs come
  from the selected micro-frontend.
- **L2** — partner, marketing and order source code is retained, but the businesses themselves are
  deferred: not open, not registered by default, not shown in the console. Each one reconnects only
  after its own acceptance.
- Better Auth runs as a standalone provider service; the platform identity model stays in Core.
  Deploying Core as an independent service is not implemented yet.
- Data schemas are maintained by per-service TypeORM migrations. The mainline is SQLite/MySQL; the
  PostgreSQL runtime still has gaps.
- The retained order code contains a product → order → mock payment → demo fulfillment chain. It is
  not an open capability. Real payment and cloud-provider capabilities are verified per
  combination — mock and fixture results never stand in for production conclusions.

Completed changes are archived in the [OpenSpec history](openspec/changes/archive); process
snapshots live in the [document history](docs/history/README.md).

## Phases and completion criteria

| Phase | Scope | Completion criteria |
| --- | --- | --- |
| Platform contract | Permissions, catalog, Gateway, accounts/sessions and SDK boundaries | Allowed and denied paths are verifiable, and callers match the documentation |
| Independent business services | partner/marketing/order and admin embeds | Each starts, registers, authenticates, closes a business loop and has a deployment path |
| Auth providers | Plugin connect → capability → project publish → authentication → session | The runtime really executes; cloud authorization and delivery are evidenced separately; console OAuth management is not required |
| Real channels | Payment, email/SMS, external social sign-in, AI, … | Required credentials and services are in place, and real or sandbox requests produce evidence |
| Deployment and extension | Auth Core extraction, shared state, module frontends | Dedicated changes verify isolation, failure and permission boundaries; no target is claimed as implemented early |

The order of the remaining Public Build work and public delivery is defined by the
[execution plan](docs/public-build/EXECUTION_PLAN.md#7-恢复开发入口). Current project state:
[current state overview](docs/public-build/CURRENT_STATE.md); per-feature evidence:
[console verification list](docs/public-build/ADMIN_FUNCTION_VERIFICATION.md); the single release
progress table: [main requirements §9](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度).
Delivered modules are not rebuilt; whether the source can be published and whether a version can be
released are checked separately per the [release guide](docs/RELEASING.md).

## Standing constraints

1. The platform owns business accounts, sessions and authorization; providers supply proof; business
   services never receive platform root signing secrets.
2. Services integrate through an explicit scope, manifest, Gateway target and granted permissions;
   resource permissions are still enforced server-side.
3. First-party database configuration reuses the shared mechanism; third-party services keep
   independent database and credential boundaries. The two must not be conflated.
4. The project is not yet launched: interfaces and test data get no compatibility branches for old
   shapes. Changes update callers together, and schema changes go through migrations.
5. Release, probing, real authentication and acceptance stay separate. Partial coverage and
   unexecuted scenarios are marked as such — never hidden behind numbers or green status.
6. CI, tests and Agent/CLI tooling are different things. The CLI provides a stable invocation
   surface; it does not define a fixed business acceptance engine.

## Deferred scope

The three businesses, AI translation and full backup/restore are explicitly deferred. Native SMS,
anonymous and scan-code extensions, optional provider OAuth management, standalone Auth Core
deployment, the PostgreSQL runtime, real channels and the module micro-frontend all need explicit
implementation conditions before they start. The backup deferral must be aligned with the original
release gate in writing; an unverified recovery is never reported as done. Details:
[Tasks](TASKS.md).

Reference targets: [platform capability requirements](docs/PLATFORM_CAPABILITY_REQUIREMENTS.md),
[infrastructure goals](docs/INFRASTRUCTURE.md),
[current documentation entry](docs/README.md). Research and early designs stay in the history area
and are not default implementation requirements.
