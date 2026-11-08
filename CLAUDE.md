# Mosaic Base Development Guide

Project and interface rules live in this guide. The documentation entry point is [docs/README.md](docs/README.md); maintenance rules live in [DOCUMENTATION](docs/DOCUMENTATION.md). Before changing anything, read the relevant implementation, its callers and the applicable specs — never infer current capability from historical handoffs or old test counts.

## Default runtime composition

| Layer | Current entry | Responsibility |
| --- | --- | --- |
| L0 admin | packages/mosaic-admin, 8090 | Next.js, in-app official shadcn, bilingual (zh/en), BFF with HttpOnly sessions |
| L0 portal | packages/optimus-next, 8086 | Server-only ingress: pathPattern dispatch, session renewal, proxy — no pages |
| L0 site | packages/default-site, 8184 | Default site: home/auth/profile/404, sitemap/robots, MF asset shelves, registration-driven nav |
| L0 zones | packages/zone-content, zone-marketing | Registered page namespaces (blog/docs/demos, marketing) — URL set via service catalog rows |
| L1 | packages/optimus-api, 8084 | Platform API, identity & permissions, service catalog, Gateway, content & media |
| L2 | examples/mosaic-notes and standalone apps | Own pages, business data and migrations; consume platform capabilities via SDK/HTTP |

The default production install is [CMS Compose](docker-compose.cms.yml): Core, Portal and Admin with SQLite/local persistence — no Redis required. The default cache is in-memory and auth state is database-backed with atomic updates; Redis is an optional combination, and when the auth-state store is unavailable the system must not silently degrade. MySQL and cloud storage are optional combinations; PostgreSQL is outside the current support commitment.

The legacy optimus-ui codebase and the partner/marketing/order sources are retained, but they are not part of the minimal development or default deployment combination. Do not bring up every deferred service with dev:all. Follow the [root development entry](zh-CN/README.md#开发入口) and the [environment guide](docs/ENVIRONMENT.md) to prepare configuration and build the shared packages, and start only the services the current task needs. There is no pre-seeded universal admin and no guaranteed passwordless login.

## Implementation boundaries

- The product name is Mosaic Base; handle new code per [BRAND](docs/BRAND.md). Our own packages are unified under @mosaic-base/*; CLI names, SDK exports, variables and protocols migrate separately per the [technical naming boundary](docs/NAMING.md).
- Interface rules during active development: the project has not launched — APIs, SDKs and component interfaces carry no backward-compatibility promise. Changing an interface updates in-repo callers, documentation and tests in the same change, and deletes endpoints, aliases and delegation layers that exist only for legacy call forms; never add compatibility code for hypothetical external consumers. Stable interfaces and the compatibility policy are decided before launch.
- Development test-data rules: historical test data carries no compatibility requirement — a model change may clear the affected module's old test data and rebuild the current test baseline. No backfills, legacy-name conversions or runtime compatibility branches keep old test configurations, accounts or sessions working. Scope every cleanup by module, use the existing schema management mechanisms, and record the actual impact.
- The admin UI uses the in-app official shadcn; do not create a new shared UI package. Admin bilingual behavior, theming, whitespace, keyboard and error states follow the [UI conventions](docs/public-build/ADMIN_UI_COMPONENT_AUDIT.md).
- Business apps own their databases and migrations; they must not import Core entities or share platform business tables. Extend through [application integration](docs/APPLICATIONS.md), the [SDK](docs/SDK.md) and the [app-development skill](.agents/skills/mosaic-app-development/SKILL.md).
- Platform routes reuse the service catalog's scope/target; app-local routes are declared by the app itself — do not add a Core route for every business endpoint. Menu visibility is not business authorization.
- Identity verification and permission checks run server-side, reusing the shared guards, resource policies and service capability grants — never replace wildcard permission matching with handwritten perms.includes.
- Data structures evolve through each service's TypeORM migrations; runtime DB_SYNCHRONIZE=false. Handle database, secrets and identity security per their respective constraints; do not add compatibility branches for legacy test accounts or configurations.
- Configuration is injected through protected environment variables. Never print .env files, keys, passwords, cookies or signed preview URLs. Examples describe key names and configuration contracts only.

## Verification & delivery

Establish a reproducible failure or a concrete requirement first, run the checks that genuinely apply, and report actual results and limitations. A passing production build plus targeted tests does not mean the whole API type-checks or the entire repo test suite is green. Acceptance runs write clearly-scoped temporary data and must not reset an existing experience site.

```sh
pnpm check:docs
node --test scripts/check-docs.test.mjs
pnpm check:ports
pnpm check:licenses
openspec validate --specs --strict
git diff --check
```

Choose package-level tests and builds according to the change; commands live in each package README. Compile and read the documentation/SDK shared examples with pnpm --filter @mosaic-base/portal check:doc-examples; commands that need a local Core must confirm the service is ready first. SDK artifact installation and deployment outside this repository is still accepted per T17 — do not describe it as published to public npm.

Overall status is updated only in [main requirements §9](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度). Documentation governance: guides do not accrue iteration logs; TASKS indexes only open and deferred work; a completed change syncs to the main specs and is then archived; superseded or stopped plans keep their original open facts; historical acceptance records and version-map records are not evidence of current capability; when moving a document, fix current references and never create old-path placeholders. Detailed maintenance rules live in the [documentation governance rules](docs/DOCUMENTATION.md). The recovery development entry is in the [execution plan](docs/public-build/EXECUTION_PLAN.md#7-恢复开发入口).

Source-code openness and version release are accepted separately per the [release guide](docs/RELEASING.md); passing documentation checks does not mean all dependencies are safe or a full release has happened.
