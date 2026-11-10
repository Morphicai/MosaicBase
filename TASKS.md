# Open Work Index

This file lists only unfinished and explicitly deferred work; detailed execution lists live in the
corresponding OpenSpec change. Historical logs: [archive index](docs/history/README.md). Global
goals: [Roadmap](ROADMAP.md). Status is verified against source code and real evidence — never
inferred from old completion percentages in earlier documents.

## In-flight changes

Public Build console work, the Portal SDK, standalone apps/skills and the clean Docker
install/volume rebuild each have their own acceptance records; the open-source preparation slice
(license/security scanning, CI baseline for MySQL schema, permission snapshots and auth fixtures)
closed and was archived on 2026-10-21. Private-channel enablement, the public network and the
same-version release candidate remain to be accepted in the final deployment step per T10–T12.
Current priorities and deployment decisions:
[iteration direction 2026-10-21](docs/public-build/ITERATION_DIRECTION_20261021.md).

The headless Shell/MF, the standalone default site, the Notes user flows and the default
production deployment passed in-repo acceptance — usage in
[application integration](docs/APPLICATIONS.md) and [self-hosting](docs/SELF_HOSTING.md). Out-of-repo
installation, the business SDK and a second Next consumer were accepted through real deployments —
integration in the [developer kit](docs/DEVELOPER_KIT.md). Administrator sessions and application
operations are closed loops; the remaining work is in the table below.

To resume development, read the
[resume entry](docs/public-build/EXECUTION_PLAN.md#7-恢复开发入口) and the
[main requirements status table](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度). The public demo
and the full-version candidate are accepted separately at the end, per the
[deployment-postponed decision](docs/public-build/ITERATION_DIRECTION_20261021.md).

| Change | Genuinely remaining scope |
| --- | --- |
| [Identity architecture refactor](openspec/changes/identity-source-method-application/tasks.md) | **Current mainline.** P1 consumption policies and P2 first-class applications plus the unified chain are delivered and evidenced (2026-11-02 Keycloak dual-line probe, sqlite/MySQL migration replay; 2026-11-03 two deep reviews with 26 findings resolved, plus an independent black-box E2E re-run, 3× 21/21 with no flakes — see [verification](openspec/changes/identity-source-method-application/verification.md) and the [E2E archive](docs/history/auth-e2e-2026-11-03/report.md)); P3 shipped the WeChat spec and fixed the adapter contract. Remaining: 3.1/3.2 extracting `@mosaic-base/auth` and `auth-providers` packages (large, can be its own change), 3.5 StorageAdapter SPI (deferred option), 4.1 three-part documentation rewrite |
| [Tenant SSO domain routing](openspec/changes/archive/2026-11-02-tenant-sso-domain-routing/tasks.md) | Delivered and archived (2026-11-02). The Keycloak line passed real integration; the Entra ID line waits for the customer-side tenant and then repeats the same procedure |
| [Cloud object storage verification](openspec/changes/storage-cloud-provider-verification/tasks.md) | Code and environment variables delivered first by decision; test buckets and real-request verification for R2, Supabase S3, AWS S3 and Volcano TOS remain |
| [Account identifier ownership](openspec/changes/archive/2026-11-02-auth-account-identifier-ownership/tasks.md) | Delivered and archived (2026-11-02). Only the real multi-provider Google subject/proof comparison remains (3.3) — real tenant credentials are not ready, and fixtures do not replace the comparison |
| [Native identity methods](openspec/changes/auth-local-identity-providers/tasks.md) | Native SMS provider, phone OTP/rebind/recovery and delivery acceptance; Supabase OTP shipped separately; the WeChat driver is implemented and its spec moved into the main specifications with the identity refactor (3.3) |
| [Auth Core standalone deployment](openspec/changes/auth-service-extraction/tasks.md) | Not implemented; scheduling yields to the identity refactor proposal. Core currently lives in optimus-api and the Better Auth microservice is the provider |
| [Gateway hardening](openspec/changes/gateway-runtime-hardening/tasks.md) | Real admin/non-superadmin interaction and the merged-route boundary acceptance |
| [Order service extraction](openspec/changes/extract-order-service/tasks.md) | Real/sandbox payment callbacks and functional-equivalence closure. A mock payment is never reported as a real channel |
| [Platform closed loop](openspec/changes/platform-closed-loop/tasks.md) | Remaining real AI/translation acceptance follows its own list; no stale completion numbers are reused |
| [Micro-frontend](openspec/changes/micro-frontend/tasks.md) | Module loader/sharedPeers/mount lifecycle and the first real module. iframe and Zone are not a module |
| [Secrets management](openspec/changes/archive/2026-11-05-secrets-management/tasks.md) | Delivered and archived (2026-11-05, G1/G2 green): secret group × key × per-environment value versioning, write-only access, ref-resolution SPI and the console `/secrets` page. Rotation propagation and external SPI integration wait for phase two (see the deployment control plane) |
| [Deployment control plane](openspec/changes/deployment-control-plane/tasks.md) | In progress (2026-11-05): contract, projection, manifest, orchestration, integration gate, permission codes, inspection alerts, and delivery/security docs are implemented and tested (evidence in the change's verification.md). Outstanding: real GitHub/GitLab/SMTP evidence, sidecar spec measurement, the nine-step zero-account replay, console UI acceptance. The real Coolify full loop became a developer-supplied sidecar replay (scope change 2026-11-06; orchestration tests and the integration gate carry the semantic coverage). Push auto-deploy and Dokploy are phase two |
| [C-end business split](openspec/changes/archive/2026-11-10-split-c-end-business/tasks.md) | Delivered and archived (2026-11-10). Waves 1–3 (pattern engine + `pathPattern` contract + portal dispatch + admin probe; `site-kit` shared primitives, data-driven nav, dynamic home renderer; blog/docs/marketing extraction) implemented 2026-11-08 and consolidated into `zone-content` + `zone-marketing` per consolidate-c-end-apps. 4.1 verdict: keep the `mosaic_i18n` single MF artifact (consumer surface = shell chrome + per-app capability SDKs, real-browser regression green). 4.2 dual-combination acceptance green (media byte-exact checks initially blocked by the dev stack's unconfigured storage; resolved the same day via the local-default connection + the 16-row `storage-inventory.cjs` mapping — see the verification addendum); the cross-language soft-navigation stale-chrome bug found during acceptance was root-fixed (cross-language links are document boundaries). Zone images build and smoke green (2026-11-10) and the optional [zones Compose overlay](docker-compose.zones.yml) wires them into the CMS stack via `MOSAIC_ZONE_*_BASE_URL`; whether a zone target joins the default compose remains a separate decision |
| [C-end app consolidation](openspec/changes/archive/2026-11-10-consolidate-c-end-apps/tasks.md) | Delivered and archived (2026-11-10): renames, zone-content merge, sitemap aggregation, plus 2026-11-09/10 runtime fixes (LanguageSwitch hydration, AppLink, Tailwind v4 `@config`, white-flash fix, Gateway + Portal WS tunnels, Portal upgrade Origin stripping, `dev:c-end`). Dual-combination acceptance (2.4/4.2) green with browser evidence in the change's verification.md; idempotent zone provisioning lives in [zone-businesses provision.mjs](examples/zone-businesses/provision.mjs) |

## Explicitly deferred items and their conditions

- **Partner, marketing and order businesses** — coming soon; not registered by default and not shown
  in the console. Source and business data are retained. Each reconnects only after its old
  functionality is re-checked, real operations and the bilingual UI are completed, and business
  acceptance passes. The payment-specific work for orders stays in the change table above.
- **Optional provider OAuth management** — standardized revoke/scope/reauthorization, Supabase
  upstream configuration write and automatic key creation. Normal integration does not depend on
  it; the old plan lives in the [retired changes area](docs/history/retired-changes) and will be
  re-scoped against the current plugin boundary.
- **Anonymous runtime and real scan-code/device-confirmation providers** — not implemented. Protocol
  and custom-component extension points are not actual login capabilities.
- **Wider real cloud social login, email/SMS delivery, cross-provider same-email ownership** — each
  verified per configuration and proof; conditions in the [acceptance guide](docs/AUTH_ACCEPTANCE.md).
- **Console SSO real integration** — Feishu (2026-11-04, 11/11) and Slack (2026-11-05, 13/13)
  closed the full loop with real tenants/workspaces and were archived; see the
  [Feishu acceptance](openspec/changes/archive/2026-11-05-feishu-live-verification/verification.md)
  and [Slack acceptance](openspec/changes/archive/2026-11-05-slack-oidc-onboarding/verification.md).
  Only the Feishu-side negative test (email mismatch must be rejected) is left, waiting for a second
  real Feishu member account; the negative path is covered by unit tests and was already exercised
  for real against Slack's IdP.
- **Better Auth multi-instance settings sync and key rotation** — no plan yet; current runtime
  switching targets a single-provider process.
- **Mosaic as an IdP** (outbound OIDC/SAML provider for Feishu enterprise SSO and "sign in with a
  Mosaic account" in our own projects) — explicitly paused on 2026-11-05 after exploration: high
  complexity, low priority. Facts to know before restarting: platform tokens are fully symmetric
  (no RS256/ES256, no JWKS, no key rotation); `op_auth_application` has no OAuth client concept (no
  client_id/secret, no redirect URI allowlist); there is no hosted platform login/consent page;
  `auth-provider-better-auth-service` ships an OIDC provider but its account store is separate from
  Core's identity domain and RCAM chain; the protocol requirements (SAML/OIDC) for Feishu enterprise
  SSO are not yet investigated. Restart with an exploratory change, not with implementation.
- **PostgreSQL** — a temporary empty database passing migration checks does not mean the application
  starts. Entity datetime and other runtime types still need a unified audit; the mainline remains
  SQLite/MySQL on the same TypeORM migrations.
- **Custom OTP auth form HTTP 404** — appeared once, passed on independent and full re-runs, cause
  unconfirmed; stage diagnostics were added, evidence in the
  [chunk upload security acceptance](openspec/changes/archive/2026-10-15-public-build-chunk-upload-security/verification.md).
- **Repository-wide type check** — existing Sentry/TypeORM type conflicts, legacy OSS/decorator test
  references and some other type issues remain. Kept as separate tech debt; passing targeted auth
  tests never becomes "the whole repo type-checks".

## Platform and frontend debt

- New console/API/SDK, the C-site reference and standalone extensions/skill each have their own
  acceptance; open-source material, security, the public network and the same-version candidate
  are re-verified before release. Evidence: [console verification list](docs/public-build/ADMIN_FUNCTION_VERIFICATION.md);
  order: [execution plan](docs/public-build/EXECUTION_PLAN.md).
- **Public Build deployment and the full release** — the new console's baseline capabilities are
  accepted per their own changes; Docker/Caddy, public guides, a real demo and the version-candidate
  acceptance continue per the
  [main requirements status table](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度).
  AI translation waits for the Agent foundation; backup/restore is explicitly deferred.
- **Optimus legacy migration** in CLI, SDK exports, variables, headers, state and identity — package
  scope is already unified under `@mosaic-base/*`; the rest follows an independent change built from
  the [technical identifier list](docs/NAMING.md#follow-up-order-and-acceptance), separating display copy from
  persisted/cryptographic impact.
- **order-service operational role** — the order/product permission scope needs a business decision;
  paired resources on other services do not imply automatic weighting.
- **Permission snapshot scanner, MySQL schema diff and auth-fixture CI** went green on 2026-10-20
  and were archived with the open-source preparation change.
- **Legacy RolesGuard and its two call sites** still need removal; the unified permission chain is
  already in place — verify against actual source calls.
- **Activity management** — the write button and the read-only controller disagree; decide either to
  add write capability or to remove the entry point.
- **Frontend dead pages/backup routes/menuMigration, the duplicate business ArticleSDK, shared
  editor button permissions** — handle after checking the concrete call sites.
- **Dashboard data source, Ant Design version cleanup, internal i18n modularization** — follow
  product scope decisions.
- **harness-fe type exports / default WS address** — a project-side configuration works around them;
  upstream fixes are tracked separately.

## Documentation maintenance

Completed changes are synced into the main specifications and archived; stopped or superseded plans
keep their original unfinished facts. Do not copy old progress here again. Maintenance entry points:
[docs index](docs/README.md), [governance rules](docs/DOCUMENTATION.md). From this change on, this
file and the roadmap are maintained in English.
