# Mosaic Base

<p align="center"><img src="packages/brand/assets/mosaic-base-mark.svg" alt="Mosaic Base logo" width="140"></p>

<p align="center"><strong>AI-native business platform base</strong> — self-hostable, with a built-in CMS,
identity &amp; permissions and an API Gateway. Business apps (orders, store, CRM, …) grow as tiles
on one shared base.</p>

<p align="center">
<a href="docs/README.md">Docs</a> ·
<a href="docs/SELF_HOSTING.md">Self-hosting</a> ·
<a href="docs/SDK.md">SDK</a> ·
<a href="CONTRIBUTING.md">Contributing</a> ·
<a href="docs/RELEASING.md">Releasing</a>
</p>

**English** · [简体中文](zh-CN/README.md)

![AI-native business platform base — business capability grows as tiles on one shared base](docs/assets/base-tiles.svg)

> Status: the source repository and GHCR images are public. Git tags and versioned image tags
> exist, but the full same-version Public Build, GitHub Releases, public npm packages and an
> accepted official read-only demo remain pending. See [Status & limitations](#status--limitations).

## What is Mosaic Base

**Names at a glance** — the product is **Mosaic Base** (short **Mosaic**); the repository is
**MosaicBase**; packages use `@mosaic-base/*`; images are `ghcr.io/morphicai/mosaic-*`
(single image: `ghcr.io/morphicai/mosaic`). Full layer-by-layer table:
[NAMING](docs/NAMING.md).

Mosaic Base is not "just a CMS". It is a governable application platform: one **Gateway** as the
security boundary, a **Manifest** as the application contract, **permissions** as the authorization
control, shared capabilities (identity, content, media, i18n, storage), and independent apps
carrying the business. The CMS is simply the first built-in app.

![How a request reaches your business — L0 access and rendering, L1 Core capabilities, L2 business apps](docs/assets/request-flow.svg)

- Browser traffic only reaches **Portal** and the **Admin console**; business services are never
  directly exposed — the Gateway is the single security boundary. Browser flows into L2 travel
  through the Gateway's four planes (`page`/`publicApi`/`admin`/`internal`); the internal plane and
  service client are for service-to-service calls.
- Each app owns its pages, data and migrations; the platform owns identity, permissions, content
  and routing. New L2 services register a `scope/target` once — no per-route wiring in L0.
- Layers: **L0** access & rendering · **L1** platform capabilities (Core) · **L2** business apps.
  Deep dive: [Architecture](ARCHITECTURE.md) · terms: [Glossary](docs/GLOSSARY.md).

## What it can do

![Batteries included, providers pluggable — platform capabilities above the Provider/Adapter boundary](docs/assets/capabilities-pluggable.svg)

| Area | Capability |
| --- | --- |
| Content & blog | categories, rich text, draft/publish isolation, authorized preview, article translations, SSR & SEO |
| Media | upload, preview, copy link, article image picker, public/private access, reference protection |
| i18n | bilingual admin UI, manual dictionary management, import/export, SSR/CSR consumption via API/SDK |
| Accounts & governance | `/setup`, accounts & roles, identity workspace (sources → login methods with publish & policy → applications), service catalog, controlled embeds |
| App development | business, auth and server SDKs, app-development skill, and an independent-persistence Notes example to learn from |

Business apps are first-class citizens, not plugins: an **orders**, **store** or **CRM** app keeps
its own pages, data and migrations, and composes identity, permissions, content, media, i18n and
storage from the base through SDKs and HTTP contracts.

## How it is different

![What you get vs. what you assemble — Mosaic Base against classic CMS, headless CMS and self-assembled stacks](docs/assets/differentiation.svg)

No single product covers this positioning (see the
[competitor & architecture research](docs/history/research/COMPETITOR_REFERENCE_RESEARCH.md)):
Mosaic Base composes proven layers behind one contract instead of shipping one narrow tool.

Mature infrastructure is deliberately kept behind Provider/Adapter boundaries — CMS patterns from
Directus/Payload, base capabilities from Appwrite/Supabase, app manifests & grants from
Saleor/Shopify, gateway concepts from Kong/APISIX, identity protocols from Keycloak.

## Logo & design

The mark is a **three-piece top view — two modules (widths ≈ 6:4) resting on one full-width base**
(base height = 37.5% of the figure). The modules speak for **Mosaic** — business apps as
interchangeable tiles; the base speaks for **Base** — one shared platform foundation. The figure
states the product promise directly: **business capability grows as tiles on a common base**.

![The mark states the product promise — modules are Mosaic tiles, the base is the shared platform foundation](docs/assets/logo-anatomy.svg)

- The graphic is the product metaphor, **not** a runtime architecture diagram — runtime layers are
  L0/L1/L2, see [Architecture](ARCHITECTURE.md).
- Primary color `#7973E8`; black/white variants for mono print. Geometry and all assets
  (SVG/PNG/ICO, wordmark) are single-sourced from the brand package — full spec in
  [BRAND](docs/BRAND.md).

## Quick start — run it

Requirements: Docker Engine with Compose v2.

### Single image (recommended for evaluation)

One container runs everything: Core, Portal, Admin, Default Site and a built-in
PostgreSQL for the content engine. The platform database defaults to SQLite — zero
external services needed.

```sh
# Build from source

git clone https://github.com/Morphicai/MosaicBase.git mosaic-base
cd mosaic-base
docker build -f Dockerfile.single -t mosaic:latest .

# Run (30–120 s to first-ready on an empty volume)

docker run -d --name mosaic \
  -p 127.0.0.1:8086:8086 -p 127.0.0.1:8090:8090 \
  -v mosaic-data:/data \
  -e SITE_PUBLIC_URL=http://localhost:8086 \
  -e MOSAIC_OAUTH_ISSUER=http://localhost:8086 \
  -e MOSAIC_MCP_RESOURCE_URL=http://localhost:8086/mcp \
  --restart unless-stopped --stop-timeout 120 \
  mosaic:latest
```

- **Default site**: <http://localhost:8086>
- **Admin console**: <http://localhost:8090> — open `/setup` to create the administrator

GHCR image (publicly readable): `ghcr.io/morphicai/mosaic:latest` — replace `mosaic:latest` in
the command above to use the prebuilt image. Image version tags omit the Git tag's leading `v`
(for example, Git tag `v1.1.10` maps to image tag `1.1.10`).

**Next steps after evaluation**: [SDK guide](docs/SDK.md) to call platform APIs,
[application integration](docs/APPLICATIONS.md) to build a standalone app,
[developer journey](docs/DEVELOPER_JOURNEY.md) for the full path.

### Multi-container (production / cluster)

Per-role images with independent scaling, updates and process isolation.
Images are published to GHCR (`ghcr.io/morphicai/mosaic-*`) on every push to `main`
and on version tags. No source checkout or build step is required — only the Compose files
and the launcher:

```sh
curl -fsSL -o docker-compose.cms.yml https://raw.githubusercontent.com/Morphicai/MosaicBase/main/docker-compose.cms.yml
curl -fsSL -o docker-compose.image.yml https://raw.githubusercontent.com/Morphicai/MosaicBase/main/docker-compose.image.yml
curl -fsSL -o stack.sh https://raw.githubusercontent.com/Morphicai/MosaicBase/main/deploy/stack.sh
chmod +x stack.sh && mkdir -p deploy && mv stack.sh deploy/
MOSAIC_STACK_IMAGES=1 MOSAIC_IMAGE_TAG=latest deploy/stack.sh   # pull + start + wait until healthy
```

Pin a specific release with `MOSAIC_IMAGE_TAG=1.1.10` for production; use `sha-<commit>`
for reproducible environments. GHCR version tags omit the Git tag's leading `v`. The launcher generates `.env` with independent random secrets
(values are never echoed), starts the stack and waits for health.

### From source (developer iteration)

```sh
git clone https://github.com/Morphicai/MosaicBase.git mosaic-base
cd mosaic-base
deploy/stack.sh          # build + start + wait until healthy + summary
```

Builds the Core, Portal, Default Site and Admin images locally. Then:

1. Open `http://localhost:8090/setup` and create your admin — there is no pre-seeded account.
2. Explore: admin console on `http://localhost:8090`, public site on `http://localhost:8086`,
   Core API on `http://127.0.0.1:8084/api`.
3. Verify the basics machine-readably: `node deploy/probe.mjs --json` (P0 passes → base loop closed).

For production configuration (real domains, managed secrets), raw `docker compose` steps and the
support matrix, follow the [Self-hosting guide](docs/SELF_HOSTING.md). Day-to-day commands:
[deploy/README](deploy/README.md). The former Zeabur deployment path is retired and
[frozen as a historical asset](docs/history/ZEABUR.md); the current self-hosting direction is the
[iteration direction 2026-10-21](docs/public-build/ITERATION_DIRECTION_20261021.md).

## Develop & extend

Development is one closed loop: deploy the stack, operate the built-in capabilities, extend with a
business app, ship it through the Gateway — then iterate.

![Deploy to extend closed loop — deploy, operate, extend, ship, iterate without rebuilding the base](docs/assets/deploy-extend-loop.svg)

To work on the platform itself, follow the [source development setup](docs/ENVIRONMENT.md#local-startup)
for Node 22, pnpm 9.15.4, `mxenv`, the local configuration files and the first build.
`pnpm dev:cms` starts Core, Portal, Default Site and Admin in one terminal. It initializes the
[official MF registry](docs/MF_REGISTRY.md) from the build outputs; there is no per-site mapping.
Use `pnpm dev:cms --postgres` to develop against the full Payload content path described in the
[source development setup](docs/ENVIRONMENT.md#local-startup).
For the C-end dev topology with optional Content Blog (5 processes), run `pnpm dev:c-end`
after the builds and the one-time
[Blog configuration](packages/zone-content/README.md); it fails fast on missing build
artifacts, probes service health and registry dispatch separately (`pnpm dev:c-end -- --check`
runs the checks without starting anything).
Full local setup: [development entry (简体中文)](zh-CN/README.md#开发入口). Then pick your track:

- **Build a standalone business app** (orders, store, CRM, …) —
  [application integration](docs/APPLICATIONS.md) →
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

English is the canonical documentation language for every public document: this README, the deep
guides in docs/, the deploy toolkit, examples, package READMEs and the app-development skill are all
maintained in English. The Chinese README is a concise navigation guide (positioning snapshot, quick
start, development entry) that deep-links into the English sections; internal planning documents stay
in Chinese and are marked (Chinese) where this index links to them. Docs maintenance rules:
[DOCUMENTATION](docs/DOCUMENTATION.md); run `pnpm check:docs` to validate document references.

## Status & limitations

- Source code and GHCR images are public, but the full first Public Build is **not accepted yet**.
  Git tags `v1.0.0`–`v1.1.10` and publicly readable GHCR `latest`, `sha-<12>` and version tags
  exist; GitHub Releases and public npm packages do not. Main has advanced beyond `v1.1.10`, and
  neither tags nor a successful image smoke test replace the same-version A-01–A-12 acceptance.
- The public development experience site is not an accepted official read-only demo. The official
  demo still needs its own same-version, anonymous read-only, Setup-closed and data-boundary
  acceptance. No administrator account is published.
- The default Compose configuration uses PostgreSQL, local media storage and database-backed auth
  state. Redis is optional. See [self-hosting](docs/SELF_HOSTING.md) for startup and recovery.
- Deferred by decision: AI translation, partner/marketing/order
  businesses, and the full module micro-frontend scope (the standalone Shell/MF composition,
  default site and Notes user flows are already delivered). Keeping data volumes is not disaster
  recovery.
- Cloud auth, email/SMS delivery, extra databases/storage and additional CPU platforms are
  verified per combination, not implied by the default.
- No pre-seeded admin account and no passwordless login: every instance initializes via `/setup`.
- Product name is **Mosaic Base** (short **Mosaic**); packages use `@mosaic-base/*`. Directory
  names are legacy — see [NAMING](docs/NAMING.md) and [BRAND](docs/BRAND.md). Interfaces are not
  yet stable: changes update callers, SDK, docs, examples and tests together — see the
  [development guide](CLAUDE.md). Open-source readiness and version release are accepted separately per
  [RELEASING](docs/RELEASING.md); open work lives in [ROADMAP](ROADMAP.md) and [TASKS](TASKS.md).

## License

MIT — copyright **Morphix**; third-party components keep
[their own licenses](THIRD_PARTY_NOTICES.md). Security reports: [SECURITY](SECURITY.md).
Open-source & release process: [RELEASING](docs/RELEASING.md).
