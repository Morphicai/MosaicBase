# Open Work Index

This file lists only unfinished and explicitly deferred work; detailed execution lists live in the
corresponding OpenSpec change. Historical logs: [archive index](docs/history/README.md). Global
goals: [Roadmap](ROADMAP.md). Status is verified against source code and real evidence — never
inferred from old completion percentages in earlier documents.

## In-flight changes

[Completed acceptance and deferred follow-up](docs/public-build/COMMERCE_AND_MULTI_DOMAIN_REQUIREMENTS.md#下一轮交付与验收) records Admin ESMApp, the Phase 2 shared Dev exercise, and Paddle fixed-monthly billing.

To resume deployment control plane work, start at its [task list](openspec/changes/deployment-control-plane/tasks.md).
For the public release, see the [main requirements status table](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)
and [release checklist](docs/public-build/EXECUTION_PLAN.md#7-恢复开发入口). Deployment of a demo
app on a developer host does not satisfy the public demo or release candidate criteria.

| Change | Genuinely remaining scope |
| --- | --- |
| [Application entries and navigation](docs/public-build/MOSAIC_APPLICATION_ENTRIES.md) · [Archived acceptance](openspec/changes/archive/2026-12-31-unify-mosaic-application-entries/tasks.md) | Shared Dev now serves the updated Commerce and Admin builds. Review the two-to-four permission change before V2 adoption. Storefront path handoff, original payment recovery on the target deployment and legacy projection retirement still require environment-specific verification. |
| [Application lifecycle usage acceptance](openspec/changes/archive/2026-12-09-add-application-lifecycle-mcp/ROADMAP.md) | The 14-tool MCP code is complete and archived (21/21). Build the same candidate, then verify Morphix dev, a non-homepage promotional page through MCP + GitHub Provider, lifecycle controls and public blog usage. Full Public Build remains deferred |
| [Deployment control plane](openspec/changes/deployment-control-plane/tasks.md) | Native GitLab onboarding, private-network fallback guidance and minimum sidecar host sizing remain. GitHub Provider 8.1 is complete: a real organization private repository, read-only Deploy Key, Coolify deployment, matching SHA and healthy service were verified, and the test application/project were deleted and read back as absent. See the [GitHub acceptance](openspec/changes/deployment-control-plane/verification.md#2026-12-09-github-私有仓真实部署). Push auto-deploy and Dokploy are phase two |
| [Register deployment app from repository](openspec/changes/register-deployment-app-from-repository/tasks.md) | **9/10.** GitLab.com registration API passed; live Gitea + GitLab.com repository registration and Coolify deployment acceptance (4.1) remain blocked on external Gitea/Coolify credentials |
| [Single-image deployment](openspec/changes/add-single-image-deployment/tasks.md) | **62/73.** Resource/performance evidence (9.1–9.6) and full acceptance (12.1–12.5) remain. Public CI smoke, readable GHCR tags and a reachable development site do not close those items. The 2026-12-05 “all remaining items complete” statement was unsupported and has been corrected. The delta specs are not synced and the change must not be archived while these items remain |
| [Identity architecture refactor](openspec/changes/identity-source-method-application/tasks.md) | **16/19.** Package extraction (3.1/3.2) and optional StorageAdapter SPI (3.5) remain (4.1 docs rewrite is complete). Restore the two Feishu Web email-authorization scenarios in the modified requirement before strict validation and archive. See [verification](openspec/changes/identity-source-method-application/verification.md) for completed work |
| [Optional invitation-claim email proof](openspec/changes/invitation-claim-email-proof-optional/tasks.md) | **0/11.** Not started; adds configurable `invitationClaimEmailProof` link policy and dedicated invitation SSO begin route |
| [Tenant SSO domain routing follow-up](openspec/changes/archive/2026-11-02-tenant-sso-domain-routing/tasks.md) | Repeat the accepted Keycloak procedure against Entra ID once the customer-side tenant is ready |
| [Cloud object storage verification](openspec/changes/storage-cloud-provider-verification/tasks.md) | Code and environment variables delivered first by decision; test buckets and real-request verification for R2, Supabase S3, AWS S3 and Volcano TOS remain |
| [Account identifier ownership follow-up](openspec/changes/archive/2026-11-02-auth-account-identifier-ownership/tasks.md) | Real multi-provider Google subject/proof comparison (3.3) once tenant credentials are ready |
| [Native identity methods](openspec/changes/auth-local-identity-providers/tasks.md) | Native SMS provider, phone OTP/rebind/recovery and delivery acceptance; Supabase OTP shipped separately; the WeChat driver is implemented and its spec moved into the main specifications with the identity refactor (3.3) |
| [Auth Core standalone deployment](openspec/changes/auth-service-extraction/tasks.md) | Not implemented; scheduling yields to the identity refactor proposal. Core currently lives in mosaic-core and the Better Auth microservice is the provider |
| [Admin ESMApp mounting](openspec/changes/archive/2026-12-30-add-admin-subapp-mount/tasks.md) | **13/13 (archived).** Local and shared Dev acceptance completed on `cand-permcode-core` / fixed `main-218cc5f0-admin` (A → B → A `40 → 41 → 42`, browser CRUD, volume asset retention, `service_revoke_esmapp` iframe fallback, audit `#15–#19`, `perm_code` `varchar(255)` fix, and cleanup). Synced spec: [admin-subapp-mount](openspec/specs/admin-subapp-mount/spec.md). |
| [Platform closed loop](openspec/changes/platform-closed-loop/tasks.md) | Remaining real AI/translation acceptance follows its own list; no stale completion numbers are reused |
| [Micro-frontend](openspec/changes/micro-frontend/tasks.md) | Evaluate the Admin menu, route ownership and module mount lifecycle after Commerce Admin acceptance. [Follow-up scope](docs/public-build/COMMERCE_ADMIN_ROADMAP.md#后续微前端分析) |
| [Message center](openspec/changes/add-message-center/tasks.md) | **16/18.** Local fixtures/tests and provider-specific records do not complete the full flows. Remaining: full bilingual invitation→activation flow (2.6) and the controlled Supabase `sms.phone` login flow (3.3). **Decision 2026-12-03: further SMS-supplier work is deferred** — Twilio is integration-verified only within its trial restrictions; Aliyun is the production SMS channel. Resend/Aliyun drivers still validate credentials by format only (no live `check()`), tracked as follow-up. No local stage result is external acceptance of 2.6/3.3 |

**处置分类（2026-12-03 静态核对代码后）** — 按「还差什么」分三类，作为后续排期依据：

- **验收待做（代码已完成，缺真实环境/凭据）**：Application lifecycle MCP 使用验收（代码 21/21 已归档，待构建后在 dev/宣传页/博客统一使用）；Platform closed loop（缺 AI key）、Cloud object storage（缺云账号）、Register-deployment-app（缺 Gitea/GitLab+Coolify）。
- **短信供应商后置（2026-12-03 决策）**：Twilio 接入已验证（Trial 仅能发预定义模板给 Verified 号，不做业务通道）；国内短信以阿里云为准；Message center 2.6/3.3 等真实验收按需推进。
- **代码未完成（真开发缺口，需排期开发）**：Deployment control plane（GitHub Provider 8.1 已完成真实验收和清理；GitLab 未写）、Micro-frontend（module loader/sharedPeers 未写）、Identity refactor（`@mosaic-base/auth` 包抽取 3.1/3.2）、Auth Core standalone（未开工）、Invitation-claim-email-proof（未开工）。
- **deferred / coming-soon（业务未上线，待业务决策）**：partner/marketing businesses（见下方 deferred 节）。

## Platform follow-ups

These six items are queued for scheduling after the current milestone. The numbers identify work items. Each can be scheduled independently. Link its implementation change and acceptance evidence here when work starts.

| Item | Proposed scope | Completion evidence |
| --- | --- | --- |
| 1. Local and deployment host cleanup | Inventory build artifacts, caches, old releases and unused images on both machines. Preview reclaimable space and protect running versions, rollback images, retained assets, data and backups. | Record bytes reclaimed per host and verify a clean rebuild, service health and rollback availability. |
| 2. Subapplication MCP | Expose approved subapplication MCP tools through one platform endpoint managed in Admin. Design an account-equivalent mode with one connection consent and no per-tool approval. Compare it with [current scope rules](openspec/specs/cms-mcp-server/spec.md). Preserve explicitly restricted clients. | Use Commerce orders to compare tool discovery and execution with the signed-in account across roles and Apps. Verify permission changes, revocation and restricted clients on the next call. |
| 3. Image size | Compare compressed transfer, unpacked layers and incremental disk cost of single-image and per-service builds. Reuse the [single-image acceptance plan](openspec/changes/add-single-image-deployment/tasks.md). | Record before and after sizes against the same source and architecture, build and cold-start times, smoke checks and rollback results. |
| 4. Admin visual design | Use Astry to review the management UI, starting with navigation, lists, forms and feedback in Services and Commerce. | Compare representative desktop and narrow-screen views in both languages. Verify keyboard use, focus, permissions and key workflows. |
| 5. Header stability | Reproduce shifts and flashes during application, domain, locale and login-state changes. Measure layout, first paint and hydration with warm and cold caches. | Compare frame recordings and Header element positions. Verify stable geometry and no blank, duplicate or incorrect account state, including full-page transitions. |
| 6. Morphix sign-in | Design Morphix Web as a login provider and as the source of a reusable login component for Mosaic. Map existing users, account binding, Realm, sessions and callback ownership. | Review both integration contracts, then verify sign-in, deep-link return, logout, existing-account continuity and rollback in an isolated deployment before cutover. |

### Commerce environment follow-up

- Commerce 交易治理 13/13 已归档，`1ebd8b1a` 已部署并通过共享 Dev 复验。目标部署实际迁域和商户 Live 实收随各自上线计划验证。 [隔离验收](openspec/changes/archive/2026-12-31-harden-commerce-transaction-recovery/verification.md#42-生产店铺迁域隔离验收) · [共享 Dev 复验](openspec/changes/archive/2026-12-31-harden-commerce-transaction-recovery/verification.md#2026-12-31-共享-dev-最终复验)
- Paddle 月付已归档。Admin 登录后读回、授权业务核单和履约交接随实际接入验收。 [验收记录](openspec/changes/archive/2026-12-30-add-commerce-paddle-subscriptions/tasks.md#共享-dev-sandbox-验收证据)

## Official site handoff

The [optional Content Blog](packages/zone-content/README.md) and the independent Docs renderer
passed [isolated acceptance](openspec/changes/archive/2026-11-19-ship-optional-content-blog/verification.md).
The [Mosaic official site](https://github.com/Morphicai/mosaic-site) is the separate application
for product, architecture, use cases and documentation. Its local migration and independent
runtime precede any deployment. The later rollout will verify pages, assets, search and locales
before explicitly transferring any existing registrations. See the
[legacy handoff notes](examples/mosaic-official-docs/README.md) for compatibility boundaries.

## Explicitly deferred items and their conditions

- **Order lifecycle controls** — order-level timeout, closing, hiding and deletion are deferred. Resume when stale orders create an operational need. Keep original payment and refund evidence available, and verify the provider can no longer collect before treating an attempted payment as closed. [Current checkout and recovery behavior](packages/order-service/README.md)

- **Independent Commerce UI package** — revisit only when another internal application needs to import the default checkout UI across build boundaries. The official Shop and hosted checkout already share `CheckoutPanel` / `CheckoutDialog` in `order-service/storefront-app`. [Checkout implementation record](openspec/changes/archive/2026-12-29-unify-commerce-checkout-api/tasks.md).
- **Independent Mosaic official site delivery** — resume after the Morphix-facing platform is stable.
  The standalone candidate passed the 28-route bilingual smoke suite, browser search, language
  switching and mobile checks. Resume with a preview deployment and rollback verification.
  [Site handoff](examples/mosaic-official-docs/README.md).
- **Advanced content modeling** — trusted native plugins, generic record relationships, rich text
  fields and independent draft publication for custom models need their own design and acceptance.
  The [content engine closeout](openspec/changes/archive/2026-11-28-unify-content-management-with-payload/tasks.md#后续范围)
  records the boundary. PostgreSQL is the supported complete mode; SQLite was evaluated as an
  isolated pilot and is not a production fallback.
- **Non-default platform-database production parity** — the platform schema (TypeORM) supports
  SQLite, MySQL and PostgreSQL as user-selectable databases and every migration keeps the
  three-dialect discipline. Before claiming full production parity for the non-default databases,
  two gaps must close: (a) the complete Payload content mode is PostgreSQL-only, and (b) MySQL has
  known schema-drift caveats in some modules and no end-to-end production-chain acceptance
  (install / Setup / media / backup-restore / container-rebuild), which today is only verified on
  PostgreSQL. Decision recorded 2026-12-02: keep all three databases — none are removed.
- **Mosaic notification capability** — design outbound email and other delivery channels as a
  separate platform capability, with configuration and delivery tracking owned there. Deployment
  health exposes [outage and projection timeout events](openspec/changes/deployment-control-plane/design.md#d9-告警边界)
  and keeps status queries usable without a notification provider.
- **Secrets management follow-up** — rotation propagation and external SPI integration are phase
  two; the initial implementation is [archived](openspec/changes/archive/2026-11-05-secrets-management/tasks.md).
- **Additional bundled C-end applications** — decide separately whether to ship more than the
  optional blog. The original page split is
  [archived](openspec/changes/archive/2026-11-10-split-c-end-business/tasks.md).
- **Partner and marketing businesses** — coming soon; not registered by default and not shown
  in the console. Source and business data are retained. Each reconnects only after its old
  functionality is re-checked, real operations and the bilingual UI are completed, and business
  acceptance passes.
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
- **Custom OTP auth form HTTP 404** — appeared once, passed on independent and full re-runs, cause
  unconfirmed; stage diagnostics were added, evidence in the
  [chunk upload security acceptance](openspec/changes/archive/2026-10-15-public-build-chunk-upload-security/verification.md).
- **Repository-wide type check** — existing Sentry/TypeORM type conflicts, legacy OSS/decorator test
  references and some other type issues remain. Kept as separate tech debt; passing targeted auth
  tests never becomes "the whole repo type-checks".

## Platform and frontend debt

- **Default-install release checks** — the current production browser runner still expects retired
  `/en-US/blog` and `/docs` pages. Separate the default Compose check from optional Blog
  and the official site, and replay the source-mode bootstrap on an empty database before release.
  The [seed inventory](docs/SELF_HOSTING.md#data-on-a-fresh-installation) identifies the remaining
  example content, redundant built-in service rows and grants for deferred businesses.
- New console/API/SDK, the C-site reference and standalone extensions/skill each have their own
  acceptance; open-source material, security, the public network and the same-version candidate
  are re-verified before release. Evidence: [console verification list](docs/public-build/ADMIN_FUNCTION_VERIFICATION.md);
  order: [execution plan](docs/public-build/EXECUTION_PLAN.md).
- **Public Build deployment and the full release** — the new console's baseline capabilities are
  accepted per their own changes; Docker/Caddy, public guides, a real demo and the version-candidate
  acceptance continue per the
  [main requirements status table](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度).
  AI translation waits for the Agent foundation; backup/restore is explicitly deferred.
- **order-service operational role** — the order/product permission scope needs a business decision;
  paired resources on other services do not imply automatic weighting.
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
