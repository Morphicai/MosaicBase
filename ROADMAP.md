# Mosaic Base Roadmap

## Goals and scope

The platform serves extensible business domains through the admin console and the public site entry,
with unified authentication, permissions, a service catalog, the Gateway and shared foundation
capabilities. Current structure: [Architecture](ARCHITECTURE.md); behavior contracts:
[specifications](openspec/specs); execution scope: [Tasks](TASKS.md). This file does not track
commits, test counts or temporary branch state.

## Current baseline

- **L0** — the mosaic-admin console, the standalone Shell/MF host, the default site and the
  server-side-only Portal, plus shared site configuration and published content. The console uses
  the in-app official shadcn components with a bilingual Chinese/English UI; embed and Zone
  integration are implemented.
- **L1** — platform API, admin authentication, C-site broker/RCAM/session, permissions, service
  catalog and Gateway. Auth SDK and Auth UI ship as separate packages; domain runtime SDKs come
  from the selected micro-frontend.
- **L2** — Commerce is an opt-in order service with an Admin workspace, buyer storefront and
  separate Mock payment provider. Partner and marketing remain deferred. The default installation
  enables no Commerce service. [Commerce acceptance and follow-up](openspec/changes/archive/2026-12-24-add-commerce-product-content/handoff.md).
- Better Auth runs as a standalone provider service; the platform identity model stays in Core.
  Deploying Core as an independent service is not implemented yet.
- Data schemas are maintained by per-service TypeORM migrations. The mainline is SQLite/MySQL; the
  PostgreSQL runtime still has gaps.
- Commerce acceptance covers catalog, orders, Mock payment and fulfillment. Paddle Sandbox has
  verified one-time payment, signed notifications and a partial refund on the original Mosaic
  order, and the one-time + fulfillment/refund handover loop is archived. [Archived one-time checklist](openspec/changes/archive/2026-12-29-add-commerce-paddle-checkout/tasks.md) · [Paddle fixed-monthly subscriptions](openspec/changes/archive/2026-12-30-add-commerce-paddle-subscriptions/tasks.md).

Completed changes are archived in the [OpenSpec history](openspec/changes/archive); process
snapshots live in the [document history](docs/history/README.md).

## Phases and completion criteria

The application delivery preview is public. Its scope and the remaining full release checks are
recorded in the [Public Build requirements](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度).

Mosaic Base supports multiple approved hostnames on one Portal, with a default application
and configurable path mounts per host. The shared Header opens the preferred Blog and Shop entry points and links the brand to the main site. A signed-in buyer completed a Paddle Sandbox purchase on the Shop subdomain in shared Dev.
[Multi-domain acceptance](openspec/changes/archive/2026-12-26-add-portal-domain-mappings/tasks.md) · [Navigation and site login acceptance](openspec/changes/archive/2026-12-27-implement-portal-site-navigation/tasks.md).

The [Commerce recovery acceptance](openspec/changes/archive/2026-12-31-harden-commerce-transaction-recovery/verification.md)
covers payment and refund recovery, business delivery and storefront migration. Mosaic supplies the
adapter. Each deployment owns its Paddle merchant configuration and decides when to enable sales.
Live readiness depends on the operations supported by the configured connection.

The [platform follow-up queue](TASKS.md#platform-follow-ups) tracks host cleanup, unified subapplication
MCP access, image size, Admin design, Header stability and the Morphix Web provider and login component.
Schedule these after the current milestone.

Rehearse the Morphix AI cutover separately. It has existing users and its own applications, so map
identities and sessions, test data and route migration, and rehearse rollback before cutover.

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

Independent Mosaic official site delivery resumes after the Morphix-facing platform is stable.

Partner and marketing, AI translation and full backup/restore are explicitly deferred. Native SMS,
anonymous and scan-code extensions, optional provider OAuth management, standalone Auth Core
deployment, the PostgreSQL runtime, real channels and the module micro-frontend all need explicit
implementation conditions before they start. The backup deferral must be aligned with the original
release gate in writing; an unverified recovery is never reported as done. Details:
[Tasks](TASKS.md).

Reference targets: [platform capability requirements](docs/PLATFORM_CAPABILITY_REQUIREMENTS.md),
[infrastructure goals](docs/INFRASTRUCTURE.md),
[current documentation entry](docs/README.md). Research and early designs stay in the history area
and are not default implementation requirements.

### Extensible language support

After the SQLite content pilot, let each site register and enable its own languages at runtime.
Mosaic should have no built-in allowlist or fixed product-level limit on registered languages.
Validate and normalize [BCP 47 language tags](https://www.rfc-editor.org/rfc/rfc5646.html),
including script and region variants such as `zh-Hant-TW`, `sr-Latn` and `es-419`. Allow the site to
set display labels, text direction, a default language and fallback rules. Built-in UI translations
may cover fewer languages; that must not limit the languages available for content and app messages.

Use one locale contract across Core, Shell/SDK, Admin, import/export and public rendering. Remove
short-tag validation and Chinese/English rendering branches where they currently limit language
support. Keep visitor preference negotiation separate from content fallback. Verify that both
runtime-defined and Payload-native content can accommodate a language added after installation;
confirm adapter configuration and migration behavior before promising runtime activation for native
models. End-to-end acceptance covers registering a language, editing and importing content, SSR
and browser switching, missing translations and right-to-left layout. This does not expand the
current SQLite pilot or add automatic translation to its scope.
