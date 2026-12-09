# Mosaic Base Documentation

The guides in this directory describe the current conventions and integration paths. Normative
behavior lives in [openspec/specs](../openspec/specs); interface details are checked against the
packages' exported types and the server implementation — when they disagree, fix one side and
record the difference. Historical records are never current implementation instructions.

> **Language.** English is the canonical language of all public documentation: this index, the deep
> guides below, the package READMEs and the examples. Internal planning documents stay in Chinese
> and are marked **(Chinese)** where this index links to them. Suggested reading order for newcomers:
> [glossary](GLOSSARY.md) → [architecture](../ARCHITECTURE.md) → [self-hosting](SELF_HOSTING.md) →
> [deploy toolkit](../deploy/README.md).

## Start here (by task)

New to Mosaic Base? Follow the [developer journey](DEVELOPER_JOURNEY.md) —
from evaluation to production in four scenes.

### Run and deploy

| What you want to do | Start here |
| --- | --- |
| Install from zero and create the first administrator | [Self-hosting](SELF_HOSTING.md) → Setup → publish content and media |
| Choose local or cloud file storage | [RustFS, R2, Supabase, AWS S3, TOS and media access](STORAGE.md) |
| Run with no Redis, or add Redis | [Local cache, database auth state and optional Redis](CACHE.md) |
| Understand deployment and security limits | [Infrastructure support matrix](INFRASTRUCTURE.md) → [security boundaries](SECURITY_MODEL.md) |
| Register an application from Git or an image and deploy it | [Application deployment guide and flowchart](DEPLOY_APPLICATION_GUIDE.md) (Chinese) |
| Try manual app deployment with Gitea and Coolify | [Sidecars and deployment probe](../deploy/README.md#app-deployment-optional) → [demo app](../examples/deploy-demo/README.md) |
| Hand a repository to a contractor and debug delivery | [Deployment control-plane delivery notes](DEPLOY_DELIVERY.md) |

### Understand the project

| What you want to do | Start here |
| --- | --- |
| Learn the terminology quickly | [Glossary](GLOSSARY.md) → [architecture](../ARCHITECTURE.md) |
| Understand the positioning, capabilities and differentiation | [README](../README.md) → [platform capability requirements](PLATFORM_CAPABILITY_REQUIREMENTS.md) (Chinese) |
| Understand overall progress and what is left | [main requirements status table](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度) (Chinese) |

### Content and operations

| What you want to do | Start here |
| --- | --- |
| Define content models, publish articles or reuse metadata | [Content management and publishing](CONTENT.md) |
| Upload and use media | [Media usage](MEDIA.md) |
| Maintain branding, SEO and languages | [Shared site configuration](SITE_CONFIGURATION.md) |
| Manage translation entries | [Manual management and SSR/CSR consumption](TRANSLATIONS.md) |

### Identity, security and accounts

| What you want to do | Start here |
| --- | --- |
| Administrator login, sessions and recovery (including the image-free login option) | [Console login protection](ADMIN_LOGIN.md) |
| Authentication system, identity sources and SSO | [Authentication section](#authentication) |
| Security notes for deployers and operators | [Security for customers](SECURITY_FOR_CUSTOMERS.md) → [security model](SECURITY_MODEL.md) |

### Develop and extend

| What you want to do | Start here |
| --- | --- |
| Modify the project locally | [development entry (Chinese)](../zh-CN/README.md#开发入口) → [environment](ENVIRONMENT.md) → [contributing rules](../CONTRIBUTING.md) |
| Consume content, dictionary and identity capabilities | [SDK selection and real install sources](SDK.md) → the corresponding package README and compilable examples |
| Build a standalone application | [application boundaries](APPLICATIONS.md) → [out-of-repo developer kit](DEVELOPER_KIT.md) → [Notes example](../examples/mosaic-notes/README.md) → [app-development skill](../.agents/skills/mosaic-app-development/SKILL.md) |
| Understand application namespaces, MF packages, capabilities and activation | [Application and capability model](APPLICATION_CAPABILITY_MODEL.md) · [Earlier architecture report](public-build/APPLICATION_CAPABILITY_REPORT.html) (Chinese; historical workflow) → [MF registry operations](MF_REGISTRY.md) |
| Review the proposed separation of deployment, application and SDK declarations | [Application declaration governance design](public-build/APP_DECLARATION_GOVERNANCE_DESIGN.html) (Chinese; design draft) |
| Give an external agent a versioned product and operations reference | [Mosaic knowledge bundle (OKF)](knowledge/index.md) |
| Declare deployment parameters for an app | [mosaic.app.yaml manifest specification](DEPLOY_MANIFEST.md) |
| Connect to the Gateway or a third party | [Gateway routing](GATEWAY_SCOPE_ROUTING.md), [third-party onboarding](THIRD_PARTY_ONBOARDING.md) |

### Governance and release

| What you want to do | Start here |
| --- | --- |
| Prepare open-sourcing or a version release | [release checklist](RELEASING.md), [changelog](../CHANGELOG.md), [license notices](../THIRD_PARTY_NOTICES.md), [security reporting](../SECURITY.md) |
| Naming and brand | [package and technical identifiers](NAMING.md), [Mosaic Base brand](BRAND.md) |
| Documentation maintenance rules | [documentation governance](DOCUMENTATION.md) |

The source repository and GHCR images are public. `latest`, `sha-<12>` and versioned image tags
are anonymously readable; image version tags omit the Git tag's leading `v`. Public npm packages,
GitHub Releases and an accepted official read-only demo are not available yet. A reachable
development experience site is not the official demo. Release scope, accepted work and remaining
public delivery are tracked in the
[main requirements status table](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度) (Chinese).

The sections below are annotated **reference lists**; the task tables above are the quick entry
points, and one document may appear in both.

## Brand

- [Package and technical identifiers](NAMING.md): real `@mosaic-base/*` package names, Mosaic
  legacy locations, target names and migration acceptance.
- [Mosaic Base brand](BRAND.md): the current A-version three-piece top-view mark, wordmark, favicon,
  deployer branding and the technical naming migration boundary.

## Release requirements

- [First public build requirements and overall task progress](PUBLIC_BUILD_REQUIREMENTS.md)
  (Chinese): first-version scope, acceptance scenarios and the single progress table, separating
  implementation, module acceptance and release candidates.
- [Iteration direction 2026-10-21](public-build/ITERATION_DIRECTION_20261021.md) (Chinese):
  self-hosted multi-vendor deployment decisions after Zeabur's shutdown, the postponed deployment
  order, OOS console SSO priority and the current priority list — a decided direction.
- [Iteration direction 2026-10-20 (archived)](history/research/ITERATION_DIRECTION_20261020.md):
  meeting input and research; the OpenZeabur description was superseded by the 2026-10-21 document.
  Historical tracing only.
- [Console implementation and verification list](public-build/ADMIN_FUNCTION_VERIFICATION.md)
  (Chinese): what the real workspace implements, which items rest on browser/API/fixture evidence,
  and what is unverified or unimplemented.
- [Business improvement plan and research (archived)](history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md):
  five implementation specs and their order covering content security, configuration/import, T17
  external delivery, console sessions and application operations; A–E are closed, the research and
  trade-offs are kept for reference.
- [Execution plan](public-build/EXECUTION_PLAN.md) (Chinese): what has to happen between now and the
  public release, in which order, and what needs a human decision.
- [Current state overview](public-build/CURRENT_STATE.md) (Chinese): capabilities and boundaries of
  the current main branch; older baseline snapshots never describe later deliveries.
- [Mosaic Base Admin](../packages/mosaic-admin/README.md): the real console pages, how to run them
  and how to integrate — entry point 8090.
- [Self-hosting guide](SELF_HOSTING.md): current Compose/images, first install, persistence and
  supported combinations; the public network and the same-version candidate still need their own
  acceptance.
- [Public Build process and evidence index](history/public-build/README.md): v1/v2, later deliveries
  and trade-offs, acceptance environments and stale states — not current startup instructions.
- [v1 deliverable docs (retired)](history/public-build-v1-deliverables/): the previous version's
  technical baseline, Docker self-hosting, brand notes, console, content/media and site Portal
  documents. Their visuals and UI were rejected — **do not implement from them**; what still applies
  are the requirements and acceptance criteria in the main requirements document.
- [Platform capability requirements](PLATFORM_CAPABILITY_REQUIREMENTS.md) (Chinese): long-term
  platform goals, maintained separately from the first release scope.

## Applications and SDK

- [Application lifecycle MCP execution roadmap](../openspec/changes/archive/2026-12-09-add-application-lifecycle-mcp/ROADMAP.md)
  (Chinese): the active code-first implementation, subsequent dev/promotional-page/blog usage
  acceptance, and the separately deferred Public Build sequence.
- [Application integration](APPLICATIONS.md): Portal SDK reference, own-persistence applications and
  the out-of-repo development skill.
- [Headless SDK composition spec](../openspec/specs/shell-sdk-composition/spec.md),
  [application integration](APPLICATIONS.md) and [production deployment](SELF_HOSTING.md): the
  standalone Shell, default site, Notes and dual-side MF; the
  [design record](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)
  and [acceptance](../openspec/changes/archive/2026-10-17-headless-capability-foundation/verification-p6.md)
  define the scope, while out-of-repo and public deliveries are verified separately.
- [SDK entry point](SDK.md) and [MF capability catalog](SDK.md#mf-capability-catalog): package
  responsibilities, Browser/Node producers and consumers, asset addresses and runnable examples.

## Authentication

| Problem to solve | Current document |
| --- | --- |
| Overall boundary, model, providers and delivery scope | [Authentication architecture](AUTH_ARCHITECTURE.md) |
| The RCAM abstraction, identity ownership and how it relates to business authorization | [RCAM model](AUTH_RCAM_MODEL.md) |
| Tables, unique keys, proofs and conflicts | [Account identifier model](AUTH_ACCOUNT_IDENTIFIER_MODEL.md) |
| Signing in twice with different providers, verification state changes | [Two-provider login flows](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md) |
| Own, shared or isolated account directories | [Realm / domain examples](AUTH_REALM_DOMAIN_EXAMPLES.md) |
| Connecting identity sources, managing methods and publishing projects | [console configuration](history/auth/designs/AUTH_ADMIN_CONFIGURATION_DESIGN.md), [catalog and exposure](AUTH_ADAPTER_METHOD_EXPOSURE.md) |
| Administrators signing in through Feishu and other identity sources | [Console SSO](AUTH_ADMIN_SSO.md) |
| Employees signing into a tenant site through their own IdP | [Tenant SSO domain routing](AUTH_TENANT_SSO.md) |
| Implementing a provider plugin and its console components | [adapter protocol](AUTH_PROVIDER_EXTENSION_PROTOCOL.md), [console components](AUTH_PROVIDER_ADMIN_COMPONENTS.md) |
| form / redirect / custom-ui, transactions and completion handoff | [three login modes](AUTH_LOGIN_MODES_DESIGN.md), [FormSchema](history/auth/designs/AUTH_FORM_SCHEMA_REQUIREMENTS.md) |
| Logo, top tabs, bottom icons and custom presentation | [Auth UI](AUTH_UI_PRESENTATION.md) |
| Configuring the default provider for self-hosting | [Better Auth management](AUTH_BETTER_AUTH_MANAGEMENT.md) |
| Using a provider's SMS codes | [Supabase phone OTP](AUTH_SUPABASE_PHONE_OTP.md), [phone risk boundaries](AUTH_PHONE_OTP_RISK.md) |
| Automation and real-provider acceptance boundaries | [acceptance guide](AUTH_ACCEPTANCE.md) (Chinese) |

Package-level usage: [Auth SDK](../packages/auth-sdk/README.md),
[Auth UI](../packages/auth-ui/README.md),
[Better Auth service](../packages/auth-provider-better-auth-service/README.md),
[Portal integration](../packages/default-site/docs/AUTH_USAGE.md).

## Translations and dictionary

- [Manual management and SSR/CSR consumption](TRANSLATIONS.md): supported languages, source-text
  fallback, import/export, caching and the two separate demos.
- [Dictionary API and SDK integration](../packages/client-sdk/README.md#managed-translation-entries):
  manual management, public reads, caching, fallback and the import format.
- [Mosaic official site](https://github.com/Morphicai/mosaic-site): its `/docs/sdk/i18n` page
  illustrates public translation reads with a standalone fallback.

## Content and media

- [Media usage](MEDIA.md): default local storage, public/private access, preview and copy, reference
  deletion and article SDK consumption.
- [Multi-storage connections and dynamic configuration requirements](history/public-build/STORAGE_MANAGEMENT_REQUIREMENTS.md):
  connection management, upload routing, historical file ownership and acceptance scope;
  [design and implementation plan](../openspec/changes/archive/2026-10-19-storage-multi-connection-management/design.md)
  and [actual acceptance](../openspec/changes/archive/2026-10-19-storage-multi-connection-management/verification.md)
  are archived; current usage is in the [storage guide](STORAGE.md).
- [Shared site configuration](SITE_CONFIGURATION.md): branding, SEO, languages, permissions, copy
  fallback and the public API/SDK.

## Platform and business

- [Architecture](../ARCHITECTURE.md), [roadmap](../ROADMAP.md),
  [capability requirements](PLATFORM_CAPABILITY_REQUIREMENTS.md) (Chinese).
- [Current infrastructure and support matrix](INFRASTRUCTURE.md), [environment](ENVIRONMENT.md),
  [ports](PORT_ALLOCATION.md). Long-term goals and early research live in the platform requirements
  document and the history area respectively.
- [Admin sub-application integration](../packages/admin-embed/README.md): dynamic menus,
  service-scoped identities, third-party isolation and the SDK contract.
- [Gateway routing](GATEWAY_SCOPE_ROUTING.md), [third-party onboarding](THIRD_PARTY_ONBOARDING.md).
- [Security model](SECURITY_MODEL.md), [security for customers](SECURITY_FOR_CUSTOMERS.md).
- [Permission usage guide](PERMISSIONS.md), [permission technical design](PERMISSION_MODEL.md).
- [Product purchase loop](history/ORDER_PURCHASE_LOOP.md), [Mosaic CLI](history/cli/OPTIMUS_CLI_DESIGN.md).

Visual material: [platform topology diagram](history/ARCHITECTURE.html). The diagram carries its own
version and baseline; results from a historical diagram are never acceptance for today's code.
Historical process-review artifacts are archived under [history/birdview](history/birdview/README.md)
and are not proof of current capability.

- [Console UI and component audit](public-build/ADMIN_UI_COMPONENT_AUDIT.md) (Chinese): bilingual
  coverage, standard controls, table spacing and check commands.
- [Open-sourcing and version release](RELEASING.md): public source, candidate builds, public demos
  and release assets are accepted separately.

## Status and maintenance

[TASKS.md](../TASKS.md) indexes the current open work; the detailed execution lists live in the
corresponding in-flight change. Completed changes are in the
[OpenSpec archive](../openspec/changes/archive); acceptance records and old designs are in the
[history area](history/README.md). Maintenance rules: [DOCUMENTATION.md](DOCUMENTATION.md).
