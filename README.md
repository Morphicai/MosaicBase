# Mosaic Base

<p align="center"><img src="packages/brand/assets/mosaic-base-mark.svg" alt="Mosaic Base logo" width="140"></p>

**English** · [简体中文](README.zh-CN.md)

Self-hostable application platform with a built-in CMS: admin console, user-facing site,
authentication & permissions, service catalog and an API Gateway. Standalone business apps keep
their own pages, data and migrations, and compose platform capabilities through SDKs and HTTP.

> Status: preparing the first public alpha. The repository is still private and there are no
> published images or npm packages yet — installs build from source. See
> [Status & limitations](#status--limitations).

## What is Mosaic Base

Mosaic Base is not "just a CMS". It is a governable application platform: one **Gateway** as the
security boundary, a **Manifest** as the application contract, **permissions** as the authorization
control, shared capabilities (identity, content, media, i18n, storage), and independent apps
carrying the business. The CMS is simply the first built-in app.

```mermaid
flowchart TB
  Browser["Browser"] --> Portal["Portal + reference site · L0<br/>server-side entry, SSR/SEO"]
  Browser --> Admin["Admin console · L0<br/>management UI + BFF"]
  Portal -->|"API / scope routes"| GW["Core · L1<br/>Gateway · service catalog · identity<br/>permissions · content · media · i18n"]
  Admin -->|"BFF → admin / api"| GW
  GW -->|"scope routes · page/publicApi/admin/internal"| Notes["Notes example · L2<br/>own data & migrations"]
  GW -->|"scope routes · page/publicApi/admin/internal"| Apps["Your apps · L2<br/>SDK / HTTP · own DB"]
  Notes <-->|"service client · internal plane"| Apps
```

- Browser traffic only reaches **Portal** and the **Admin console**; business services are never
  directly exposed — the Gateway is the single security boundary. Browser flows into L2 travel
  through the Gateway's four planes (`page`/`publicApi`/`admin`/`internal`); the internal plane and
  service client are for service-to-service calls.
- Each app owns its pages, data and migrations; the platform owns identity, permissions, content
  and routing. New L2 services register a `scope/target` once — no per-route wiring in L0.
- Layers: **L0** access & rendering · **L1** platform capabilities (Core) · **L2** business apps.
  Deep dive: [Architecture](ARCHITECTURE.md) · terms: [Glossary](docs/GLOSSARY.md).

## What it can do

| Area | Capability |
| --- | --- |
| Content & blog | categories, rich text, draft/publish isolation, authorized preview, article translations, SSR & SEO |
| Media | upload, preview, copy link, article image picker, public/private access, reference protection |
| i18n | bilingual admin UI, manual dictionary management, import/export, SSR/CSR consumption via API/SDK |
| Accounts & governance | `/setup`, accounts & roles, identity workspace (sources → login methods with publish & policy → applications), service catalog, controlled embeds |
| App development | business, auth and server SDKs, independent-persistence Notes example, app-development skill |

## How it is different

No single product covers this positioning (see the
[competitor & architecture research](docs/history/research/COMPETITOR_REFERENCE_RESEARCH.md)):
Mosaic Base composes proven layers behind one contract instead of shipping one narrow tool.

| | Mosaic Base | Classic CMS (WordPress/Ghost) | Headless CMS (Strapi/Directus) | Self-assembled (Supabase/Auth0 + own admin) |
| --- | --- | --- | --- | --- |
| Content & media | built-in | built-in | API-first | build it yourself |
| Admin console | full platform console: users/roles, identity workspace, services | content-focused | content-focused | build it yourself |
| Identity & permissions | multi-source login, admin SSO, invitations, RCAM ownership model | plugin ecosystem | basic RBAC out of the box | one vendor per concern |
| Business apps | first-class: own DB & migrations, Gateway scope routing, manifests, grants | plugins/themes | plugins | everything is glue |
| Deployment | one Compose stack, SQLite by default, self-hosted | simple | simple | many moving parts |

Mature infrastructure is deliberately kept behind Provider/Adapter boundaries — CMS patterns from
Directus/Payload, base capabilities from Appwrite/Supabase, app manifests & grants from
Saleor/Shopify, gateway concepts from Kong/APISIX, identity protocols from Keycloak.

## Logo & design

![Mosaic Base mark](packages/brand/assets/mosaic-base-mark.svg)

The mark is a **three-piece top view — two modules (widths ≈ 6:4) resting on one full-width base**
(base height = 37.5% of the figure). The modules speak for **Mosaic** — business apps as
interchangeable tiles; the base speaks for **Base** — one shared platform foundation. The figure
states the product promise directly: **business capability grows as tiles on a common base**.

```mermaid
flowchart TB
  subgraph tiles["Mosaic · business apps as tiles"]
    T1["CMS (built-in)"]
    T2["Notes example / your apps"]
  end
  subgraph base["Base · shared platform foundation"]
    B["identity · permissions · content · media · i18n<br/>service catalog · Gateway · storage"]
  end
  tiles --- base
```

- The graphic is the product metaphor, **not** a runtime architecture diagram — runtime layers are
  L0/L1/L2, see [Architecture](ARCHITECTURE.md).
- Primary color `#7973E8`; black/white variants for mono print. Geometry and all assets
  (SVG/PNG/ICO, wordmark) are single-sourced from the brand package — full spec in
  [BRAND](docs/BRAND.md).

## Quick start — run it

Requirements: Git, Docker Engine with Compose v2 (Node ≥ 18 only if you want the `probe.mjs`
checks). The container path is the fastest way to evaluate:

```sh
git clone https://github.com/Morphicai/morphixai-cms.git mosaic-base
cd mosaic-base
deploy/stack.sh          # build + start + wait until healthy + summary
```

The first run generates `.env` with independent random secrets (values are never echoed). Then:

1. Open `http://localhost:8090/setup` and create your admin — there is no pre-seeded account.
2. Explore: admin console on `http://localhost:8090`, public site on `http://localhost:8086`,
   Core API on `http://127.0.0.1:8084/api`.
3. Verify the basics machine-readably: `node deploy/probe.mjs --json` (P0 passes → base loop closed).

For production configuration (real domains, managed secrets), raw `docker compose` steps and the
support matrix, follow the [Self-hosting guide](docs/SELF_HOSTING.md). Day-to-day commands:
[deploy/README](deploy/README.md). The former Zeabur deployment path is retired and
[frozen as a historical asset](docs/ZEABUR.md); the current self-hosting direction is the
[iteration direction 2026-10-21](docs/public-build/ITERATION_DIRECTION_20261021.md).

## Develop & extend

To work on the platform itself you need **Node 22, pnpm 9.15.4 and `mx-env`**
(`pnpm add --global morphix-env`), plus the three package-level `.env.local` files — details in the
[environment guide](docs/ENVIRONMENT.md). Then:

```sh
pnpm install --frozen-lockfile
pnpm --filter '@mosaic-base/core^...' --filter '@mosaic-base/portal^...' --filter '@mosaic-base/admin^...' build
pnpm dev:cms             # core + portal + admin in one terminal
```

Equivalent per-terminal commands:

```sh
mx-env run --no-global -f packages/optimus-api/.env.local -- pnpm dev:api
# start the two page services in separate terminals
mx-env run --no-global -- pnpm dev:next
mx-env run --no-global -- pnpm dev:admin
```

Note: `dev:cms` starts the C-site entry on 8086 only — the full C-site experience (MF composition)
additionally needs the reference-site MF setup
([reference site config (简体中文)](packages/mosaic-site/README.md#配置与启动)).
Full local setup: [development entry (简体中文)](README.zh-CN.md#开发入口). Then pick your track:

- **Build a standalone business app** — [application integration](docs/APPLICATIONS.md) →
  [developer kit](docs/DEVELOPER_KIT.md) → [Notes example](examples/mosaic-notes/README.md) →
  [app-development skill](.agents/skills/mosaic-app-development/SKILL.md)
- **Consume platform capabilities from SDKs** — [SDK guide](docs/SDK.md);
  route through the [Gateway scope routing](docs/GATEWAY_SCOPE_ROUTING.md)
- **Declare deployment for your app** — [mosaic.app.yaml](docs/DEPLOY_MANIFEST.md);
  delivering as an external vendor: [third-party onboarding](docs/THIRD_PARTY_ONBOARDING.md)
- **Contribute to the platform** — [CONTRIBUTING](CONTRIBUTING.md)

## Documentation map

Task-oriented navigation lives in the [docs index](docs/README.md). Suggested reading order for
newcomers: [Glossary](docs/GLOSSARY.md) → [Architecture](ARCHITECTURE.md) →
[Self-hosting](docs/SELF_HOSTING.md) → [deploy toolkit](deploy/README.md).

- [Docs index](docs/README.md): current architecture, interfaces, integration and usage guides.
- [Architecture](ARCHITECTURE.md) · [Auth architecture](docs/AUTH_ARCHITECTURE.md).
- [Roadmap](ROADMAP.md) · [Tasks](TASKS.md): open and explicitly deferred work only.
- [Normative specs](openspec/specs) · [In-flight changes](openspec/changes).
- [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Releasing](docs/RELEASING.md).
- [History](docs/history/README.md): dated acceptance records, research and old plans — not
  current operating instructions.

Developer entry pages are English-first; deep reference docs are currently maintained in
Simplified Chinese and are being translated progressively — pages state their language and
last-verified date as translation proceeds. Docs maintenance rules:
[DOCUMENTATION](docs/DOCUMENTATION.md); run `pnpm check:docs` to validate document references.

## Status & limitations

- The first public alpha is **not released yet**: the repository is private; no published images,
  public npm packages, hosted demos or support windows exist. Installs build from source.
- Verified default production combination: Linux arm64, Node 22, SQLite, local media storage and
  database-backed auth state. Redis is optional; MySQL and cloud storage are separate, optional
  combinations.
- Deferred by decision: full cross-instance backup/restore, AI translation, partner/marketing/order
  businesses, and the full module micro-frontend scope (the standalone Shell/MF composition,
  reference site and Notes user flows are already delivered). Keeping data volumes is not disaster
  recovery.
- Cloud auth, email/SMS delivery, extra databases/storage and additional CPU platforms are
  verified per combination, not implied by the default.
- No pre-seeded admin account and no passwordless login: every instance initializes via `/setup`.
- Product name is **Mosaic Base** (short **Mosaic**); packages use `@mosaic-base/*`. Directory
  names are legacy — see [NAMING](docs/NAMING.md) and [BRAND](docs/BRAND.md). Interfaces are not
  yet stable: changes update callers, SDK, docs, examples and tests together — see
  [AGENTS.md](AGENTS.md). Open-source readiness and version release are accepted separately per
  [RELEASING](docs/RELEASING.md); open work lives in [ROADMAP](ROADMAP.md) and [TASKS](TASKS.md).

## License

MIT — copyright **Morphix**; third-party components keep
[their own licenses](THIRD_PARTY_NOTICES.md). Security reports: [SECURITY](SECURITY.md).
Open-source & release process: [RELEASING](docs/RELEASING.md).
