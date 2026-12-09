# Self-hosting Mosaic Base

Names at a glance: images are `ghcr.io/morphicai/mosaic-*` (single image:
`ghcr.io/morphicai/mosaic`); the repository is **MosaicBase**. Full table:
[NAMING](NAMING.md).

Build Mosaic Base from source or use the publicly readable GHCR images. This guide covers the
default CMS stack, installation, first-run setup, optional add-ons, and the configuration contract
for domains and ports.

The default configuration uses Node 22, PostgreSQL, local media storage and database-backed auth
state. Redis 7.4.11 is an optional add-on. Scope and evidence live in the
[overall status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese). Git tags and GHCR image tags exist,
but GitHub Releases, the official read-only demo and the final same-version A-01–A-12 candidate
acceptance remain incomplete. Single-image resource, security and full functional acceptance also
remain open; a successful CI smoke test or a reachable development site does not close them.

## Deployment modes at a glance

Mosaic Base supports three consumption paths. Choose based on your goal:

| Scenario | Platform DB (TypeORM) | Content DB (Payload) | Secret source | Entry |
| --- | --- | --- | --- | --- |
| **Single image** (evaluation / small prod) | SQLite file (default) or external PG/MySQL | Built-in PostgreSQL | Auto-generated at first run, stored in `/data` | `docker run` or Coolify |
| **Multi-container** (production / cluster) | PostgreSQL (built-in or external) | PostgreSQL (same or external) | `.env` (explicit, `:?` required) | `deploy/stack.sh` or Compose |
| **Local dev** (source iteration) | SQLite file | SQLite pilot (loopback only) | Local `.env` | `pnpm dev:cms` |

Key points:

- **Content engine always needs PostgreSQL** in production. The single image ships one built-in
  PostgreSQL instance used *only* for content; the platform database is independent and defaults
  to SQLite so a first run needs zero external services.
- **Secrets are never printed or committed.** Single image generates them on first run and keeps
  them in the `/data` volume; multi-container reads them from `.env`; local dev uses `.env`.
- **Only Portal (8086) and Admin (8090) are ever public.** Core, Default Site and PostgreSQL
  always bind to loopback (single image) or the private container network (multi-container).
- **Do not mix models on one data set.** Moving from single image to multi-container requires
  updating service-catalog addresses (loopback → service names). Use
  `deploy/migrate-single-to-multi.sh` to rewrite them through the management API, or update
  the service-catalog rows manually via the Admin console after restoring data.

## Default stack and support boundary

[CMS Compose](../docker-compose.cms.yml) defines four application services and a private PostgreSQL instance:

| Compose service | Workspace package | Service catalog key | Role | Host port |
| --- | --- | --- | --- | --- |
| `core` | [`@mosaic-base/core`](../packages/core) | `mosaic-core` | Platform API, Gateway, database, identity, permissions, content, media, translations, service catalog and deployment control | 8084 |
| `portal` | [`@mosaic-base/portal`](../packages/portal) | `mosaic-portal` | Public ingress, API proxy and route dispatch | 8086 |
| `default-site` | [`@mosaic-base/default-site`](../packages/default-site) | `mosaic-default-site` | Next.js renderer and browser MF assets behind Portal | Private 8184; no host port |
| `admin` | [`@mosaic-base/admin`](../packages/mosaic-admin) | `mosaic-admin` | Setup, operator login and the management workspace | 8090 |
| `postgres` | Official PostgreSQL 15 image | — | Hosts the platform and content logical databases | Private 5432 |

The Compose names are used to start services and address them on the container network. The
catalog keys identify services at runtime; see [technical naming](NAMING.md).

[Default Site](../packages/default-site/README.md) supplies pages and browser MF assets in its
own container. Portal forwards requests to `http://default-site:8184`. Core uses the same
private address for the site's catalog entry and probes its own `/api/health` endpoint.
The browser still visits the Portal origin. [Shell](../packages/shell/README.md) is a library that
loads SDKs and owns no pages. The official website is an independently registered application.

The host binds all three ports to loopback by default: Core answers local probes and same-host
consumers, while browsers reach only Portal and Admin. The root [Dockerfile](../Dockerfile)
provides the `core`, `portal`, `default-site` and `admin` targets plus the optional `notes` and `cache` targets;
`cache` is Redis 7.4.11 (Alpine packages refreshed at build time, upstream `redis` user, Redis
license unchanged).

- **Database:** `postgres-data` holds one PostgreSQL instance. Bootstrap creates `mosaic_platform`
  for TypeORM and `mosaic_content` for Payload and media metadata. Each has a separate restricted
  login. `postgres-credentials` carries the application credentials. Use fresh volumes for this change.
- **Media:** local filesystem on the `media-data` volume, directory `/data/media`.
- **Cache:** in-process memory. **Auth state:** database, stored in the platform database. Logs go to the
  `core-logs` volume. Redis is opt-in — see [CACHE](CACHE.md).
- **Service identity:** Core writes only its own derived keys into each consumer's read-only
  identity volume; `site-identity` never carries the platform master key or the Notes identity.
  The service catalog stores no secrets.
- **Database choices:** the default stack ships a private PostgreSQL instance because PostgreSQL is
  the built-in default, not because other databases are unsupported. The platform schema (TypeORM)
  supports **SQLite, MySQL and PostgreSQL** as user-selectable databases, and the migration
  discipline is kept portable across all three. The complete Payload content mode is PostgreSQL-only,
  and MySQL currently carries known schema-drift caveats in some modules — see
  [supported combinations](INFRASTRUCTURE.md#default-running-combinations).
- **Not part of the default stack:** RustFS/cloud object storage, Better Auth, and the
  partner/marketing/order services. Storage variables, Compose overlays and their acceptance
  boundaries are in [STORAGE](STORAGE.md).
- An Alpine base image is not evidence that every CPU platform works. There is no agreed resource
  floor or cross-architecture support claim; release notes only promise combinations that were
  actually run.

## Install

### Deploy Mosaic Base to Coolify

Two Coolify scenarios exist — do not confuse them:

- **Deploy Mosaic Base itself to Coolify** (this section): run the CMS platform on Coolify.
- **Deploy business apps via Coolify** (the deployment control plane): see
  [DEPLOY_APPLICATION_GUIDE](DEPLOY_APPLICATION_GUIDE.md) — Mosaic manages Coolify-deployed
  applications through its service catalog.

#### Single image on Coolify (recommended for evaluation / small production)

1. Coolify → **New Application** → **Docker Image**.
2. Configure:
   - **Image**: `ghcr.io/morphicai/mosaic:latest` (or build from source:
     `docker build -f Dockerfile.single -t mosaic:latest .` and push to your registry).
   - **Ports**: `8086` (Portal), `8090` (Admin).
   - **Volumes**: `mosaic-data` → `/data` (persistent storage for database, media, secrets).
   - **Domains**: `cms.example.com` → `8086`, `cms-admin.example.com` → `8090`
     (Traefik handles HTTPS via Let's Encrypt automatically).
3. Environment variables:
   - `SITE_PUBLIC_URL=https://cms.example.com`
   - `MOSAIC_OAUTH_ISSUER=https://cms.example.com`
   - `MOSAIC_MCP_RESOURCE_URL=https://cms.example.com/mcp`
   - Production startup fails if the OAuth issuer/resource is missing. Optional: `DATABASE_PROVIDER=postgresql` + `POSTGRES_HOST=...` for an external platform database, or `MOSAIC_CONTENT_POSTGRES_URL=...` for an external content database.
4. **Deploy**. First boot: open `https://cms-admin.example.com/setup` to create the
   administrator.

#### Multi-container on Coolify (production / cluster)

Use Coolify's **Docker Compose** deployment with `docker-compose.cms.yml` +
`docker-compose.image.yml`. Set `MOSAIC_STACK_IMAGES=1` and `MOSAIC_IMAGE_TAG=<tag>`.
See the image-based install below for the full Compose contract.

#### Choosing single image vs multi-container

| Scenario | Recommended mode |
| --- | --- |
| Evaluation, demo, personal project | Single image |
| Small production (one server) | Single image |
| High availability, independent scaling | Multi-container |
| Rolling updates per service | Multi-container |

### Image-based (recommended for source-based multi-container)

Images are published to GHCR (`ghcr.io/morphicai/mosaic-*`) on every push to `main` and on
version tags. Running from a published image requires no source checkout or build step — only
Docker with Compose v2, Node 22, and the Compose files:

```sh
curl -fsSL -o docker-compose.cms.yml https://raw.githubusercontent.com/Morphicai/MosaicBase/main/docker-compose.cms.yml
curl -fsSL -o docker-compose.image.yml https://raw.githubusercontent.com/Morphicai/MosaicBase/main/docker-compose.image.yml
curl -fsSL -o stack.sh https://raw.githubusercontent.com/Morphicai/MosaicBase/main/deploy/stack.sh
chmod +x stack.sh && mkdir -p deploy && mv stack.sh deploy/
MOSAIC_STACK_IMAGES=1 MOSAIC_IMAGE_TAG=1.1.10 deploy/stack.sh
```

Pin `MOSAIC_IMAGE_TAG` to a version for production; use `sha-<commit>` for reproducible
environments; `latest` is convenience for evaluation. GHCR version tags omit the Git tag's leading
`v` (Git tag `v1.1.10` → image tag `1.1.10`). The launcher generates `.env` with independent random
secrets and starts the stack.

### From source (developer iteration)

For source iteration, use [the development entry](ENVIRONMENT.md#local-startup).
`pnpm dev:cms` runs the four source processes against the local development SQLite platform database.
Use `pnpm dev:cms --postgres` with a configured PostgreSQL instance to develop against the same content engine
as the image-based stack. Run one mode at a time when sharing host ports.

```sh
git clone https://github.com/Morphicai/MosaicBase.git mosaic-base
cd mosaic-base
deploy/stack.sh          # build + start + wait until healthy + summary
```

Builds the four application images locally. On the same machine, restart without rebuilding:
`docker compose -f docker-compose.cms.yml up -d --no-build --wait`.

Required configuration comes from the production template
[.env.cms.example](../.env.cms.example):

| Key | Contract |
| --- | --- |
| `JWT_SECRET` | Independent random secret for platform sessions |
| `CLIENT_USER_JWT_SECRET` | Independent random secret for client-side sessions |
| `CRYPTO_SECRET` | Independent random secret used for encryption |
| `SERVICE_TOKEN_SECRET` | Independent random secret for service identity tokens |
| `MOSAIC_INTERNAL_CALL_SECRET` | Independent random secret for internal service calls |
| `AUTH_SECRET_ENCRYPTION_KEY` | 32 random bytes, Base64-encoded; must stay stable across restarts and rebuilds |
| `AUTH_IDENTIFIER_LOOKUP_KEY` | 32 random bytes, Base64-encoded; must stay stable across restarts and rebuilds |
| `MOSAIC_PREVIEW_SECRET` | Independent random secret shared by Core and Admin for preview signatures |

Generate a separate value for each key. Never commit a filled `.env`, never print its values into
logs or agent transcripts, and do not run `docker compose config`, which expands secrets. To inject
the file into the tooling instead, run
`mxenv run --no-global -f .env -- docker compose -f docker-compose.cms.yml up -d --build`.
Full rules are in [ENVIRONMENT](ENVIRONMENT.md) and [AUTH_ARCHITECTURE](AUTH_ARCHITECTURE.md).

### What the first boot does

- Core imports official Shell, Auth and content releases into the global registry. It fills
  missing selections and preserves the active revision on restart. Browser assets are available
  through Portal under `/mf/<digest>/`; Core serves Node assets on its private network.
  Default Site and Portal each use a separate service identity. See the [MF registry](MF_REGISTRY.md).
- Core runs TypeORM version migrations before listening, with `DB_SYNCHRONIZE=false`. Portal, Default Site and
  Admin wait for Core to become healthy.
- Core's health check verifies database connectivity and API status, so a fresh, not-yet-installed
  instance is still healthy. Frontend health only means the page-serving process responds;
  business behaviour and permissions are verified separately.
- Portal reads the public path-pattern registry from an internal zone directory and still
  authenticates with the `MOSAIC_INTERNAL_CALL_SECRET` protocol. Selected Node MF configuration is
  checked against the caller's own service identity, an explicit `shell-config:read` grant and the
  application owner — the platform master key is never handed to Portal.
- The environment is pinned to `production`; `TEST_MODE` and deferred backups stay off. Portal and
  Admin can report liveness before Setup. A site keeps the configuration it last read successfully;
  a failure before Setup is not cached as a permanent broken state.

### One-command lifecycle

For a local release check, build all application images from the same Git revision:

```sh
node scripts/build-cms-images.mjs --commit HEAD --with-content
```

The command builds Core, Admin, Portal, Default Site and the optional Content Zone from a Git
archive. It ignores working-tree edits, labels each image with the full source revision, and prints
an `IMAGE_OVERLAY` path only after all images are built. Start Compose with that file last. On an
empty installation with the content overlay selected, run
`up -d --no-build --wait postgres core portal default-site admin` first. Complete Setup before
starting and registering Content Zone; its health check needs the content configuration created
by Setup. For a base-only run, omit both `--with-content` and the content Compose file and use
`up -d --no-build --wait`. PostgreSQL remains a separate service.

For a local reset, stop the previous stack using its project name and the same Compose files.
Keep its named volumes. Start the new stack under a new project name (`docker compose -p <name>`)
with the new image overlay. Open `/setup` and create the administrator. A fresh installation does
not import demonstration articles. To switch back, stop the new project and start the previous
project with its original overlay and volumes.

You do not have to start services one by one. The repository ships a generic
[deploy toolkit](../deploy/README.md): `deploy/stack.sh` builds, starts, waits for health and
prints a summary; `deploy/sync.sh` incrementally syncs the source tree to another Docker host;
`deploy/probe.mjs` runs automated P0/P1/P2 verification. The first run generates `.env`
automatically (mode 600, random secrets, values never echoed). Rebuilds after a code update are
incremental through Docker layer caching.

The generated `.env` covers all eight required secrets with independent random values, which is
enough to evaluate the stack locally. Production must replace them with managed secrets and real
domains/origins before exposure.

## First run: Setup and login

1. Open `http://localhost:8090/setup` and create the administrator account: site name, account and
   password. Name and email are optional.
2. On success you are sent to the login page. Sign in with the account you just created; after
   repeated failures, complete the automatic computation challenge shown on screen — no image
   recognition is required.
3. An initialized instance refuses a second Setup. Do not wipe the database or re-run Setup to
   "get back in".

Thresholds, HTTP/API and CLI usage for login protection are documented in
[ADMIN_LOGIN](ADMIN_LOGIN.md). No CAPTCHA service, Redis or extra key is required, and public
deployments must use HTTPS.

The site defaults to `en-US` with `zh-CN` enabled. Setup writes the site name into the English
copy; use Site Settings to add Chinese names and descriptions. The production Compose stack
starts with an empty article catalog.

**Site Settings → Default homepage** lets operators override the built-in homepage's hero heading,
subtitle, button and image for each language. Leave the heading and subtitle empty to use the site
name and description. A custom button needs a label and a link. Previously configured
introductions and highlights are available under **Existing additional content** in the language
in which they were saved.

### Data on a fresh installation

Before Setup, migrations create the schema and the platform-owned Auth records: `client-app`,
`admin-app`, the `default-client` realm and its user directory. There is a disabled
`username-password` connection and binding with no credential. Installation creates no
customer account and does not enable a login method or external provider. Core startup also
creates the local storage policy, registers the platform services and prepares the official MF releases.

The [current seed definitions](../packages/core/src/shared/database/seed-definitions.ts)
add records during Setup. The first administrator, its role assignment and the site
configuration are created separately from the operator's inputs.

| Setup seed | Rows | Purpose |
| --- | ---: | --- |
| Editable roles | 7 | Administrator, Operations, Developer, Product manager, Growth marketer, Content editor, Read-only reviewer |
| Role grants | 61 | Concrete Core platform permissions, grouped by job responsibility |
| Editable article categories | 6 | Blog, Announcements, Product updates, Research, Safety & trust, Customer stories, each with English and Simplified Chinese names and descriptions |
| Public UI translations | One entry per built-in key | English and Simplified Chinese navigation, language controls, and content labels in the `portal` namespace |
| Articles and article versions | 0 | Editors add the first publication after Setup |
| Service registry | 2 | Core and Portal seed rows; the built-in catalog determines their live display names and URLs |
| Documents, document grants and dictionary | 0 | No example templates, `dynamic-content` collection or demo activity configuration |

The base starts with no demo app, deployment target, Git source, default password or external
identity provider. Categories and role templates can be edited after Setup. The source development
SQLite path still uses the legacy seed definitions, which include a sample welcome article.

Admin session state persists in the current database, so Redis is not required. Each login creates
its own session; "sign out here" and "sign out everywhere" revoke server-side. Temporary
passwords only allow a time-limited first password change — endpoints and recovery commands are in
[ADMIN_LOGIN](ADMIN_LOGIN.md). After an upgrade, old admin JWTs without a `sid` are invalid;
simply log in again. No business data is cleaned up. Keep the database volume and the original
deployment secrets if you want sessions to remain valid after a rebuild.

## Content and media smoke test

Create a category and an article in the console, fill in title and body, pick the language, upload
a real image and set it as cover or inline illustration. Save a draft and authorize a preview;
after publishing, visitors reach the article through the content SDK, or at `/blog/:id` when the
[optional Content Blog](../packages/zone-content/README.md) is registered and the article is in its
configured category. The stable URL shows an available translation or labels the original as a
fallback. The optional legacy slug route returns 404 when its requested translation is absent.

Saving a new draft of a published article must not change what visitors see. An authorized
preview shows the current draft; the public version changes only on publish. Module-level and
local production-container evidence exists, while whole-release interaction and public-network
verification continue — see the [console checklist](public-build/ADMIN_FUNCTION_VERIFICATION.md)
(Chinese).

## Optional: the Notes example business

The default CMS runs no extra business service. To try a separate user-facing application, add the
[Notes Compose overlay](../docker-compose.notes.yml) (details in the
[Notes README](../examples/mosaic-notes/README.md)):

```sh
docker compose -f docker-compose.cms.yml -f docker-compose.notes.yml up -d --build
```

Notes listens on 8186 inside the container only — no extra public port or domain. Core registers
the Zone, the embedded admin entry and the `notes.personal` MF endpoints on first boot; Notes
stores private records in its own `notes-data` volume, and its read-only `notes-identity` volume
contains only its own derived identity. After you publish a client-side authentication source in
the console, visitors reach the public list at `/notes`, manage their own notes at `/notes/mine`,
and the admin entry lives at `/embed/mosaic-notes-admin`. The backend verifies ownership itself;
private notes and console-published records stay separate.

Keep the same Compose file combination for later starts and rebuilds. Removing an optional service
does not delete its volumes; disabling it is done through console service governance.

## Optional: built-in Blog

[Content Blog installation](../packages/zone-content/README.md) adds only the Blog container to the standard CMS. Choose an existing article category and run the explicit install command after both services start. The standard CMS neither installs Blog nor changes the content tools in Admin. The [Mosaic official site](https://github.com/Morphicai/mosaic-site), including its docs, is a separate application.

## Legacy reference: the zone businesses

The old full-zone overlay is retained as a reference for previous deployments. Pre-rename
images use a different identity and transport contract. For a fresh installation, use the
optional Blog documented above and register additional business applications explicitly.
The [official site](https://github.com/Morphicai/mosaic-site) owns its Docs and marketing pages.

## Optional: Feishu as an admin identity source

The console can use a Feishu enterprise self-built application as an identity source: a
super-admin sends an invitation by email, the invitee authorizes through Feishu to activate the
account and then signs in with SSO. Setup steps (application creation, scopes, redirect
whitelist, directory-email prerequisites and trusted-origin registration) are in
[ADMIN_LOGIN](ADMIN_LOGIN.md); in production the redirect whitelist must use Core's public HTTPS
origin.

## Persistence, stop, and recovery

```sh
docker compose -f docker-compose.cms.yml logs --tail=100 core
docker compose -f docker-compose.cms.yml down
# Named volumes are kept; start again without -v
docker compose -f docker-compose.cms.yml up -d
```

Keep `postgres-data`, `postgres-credentials`, `media-data`, `oauth-identity` and the original application secrets when
recreating containers. The OAuth volume holds the persistent signing JWKS and must use the same backup and restore
window as the platform database. For a portable backup, stop all writers first, including Core and the public
ingress. Export both logical databases in the same maintenance window and preserve the media volume
or object bucket and its connection encryption key. The database dumps include the installation
identity that binds their contents.

```sh
docker compose -f docker-compose.cms.yml stop admin portal core
docker compose -f docker-compose.cms.yml exec -T postgres pg_dump -U postgres -Fc mosaic_platform > mosaic-platform.dump
docker compose -f docker-compose.cms.yml exec -T postgres pg_dump -U postgres -Fc mosaic_content > mosaic-content.dump
docker compose -f docker-compose.cms.yml run -T --rm --no-deps --user 0 --entrypoint tar core -C /data/media -cf - . > mosaic-media.tar
```

Restore to a separate Compose project with an environment file that preserves the original
application signing and encryption keys and uses distinct host ports and origins. Build the same
application version there. Start just PostgreSQL and restore into its freshly provisioned, empty
logical databases before starting Core:

```sh
docker compose -p mosaic-restore --env-file /path/to/restore.env -f docker-compose.cms.yml up -d --wait postgres
docker compose -p mosaic-restore --env-file /path/to/restore.env -f docker-compose.cms.yml exec -T postgres pg_restore -U postgres -d mosaic_platform --single-transaction --no-owner --no-privileges --role=mosaic_platform < mosaic-platform.dump
docker compose -p mosaic-restore --env-file /path/to/restore.env -f docker-compose.cms.yml exec -T postgres pg_restore -U postgres -d mosaic_content --single-transaction --no-owner --no-privileges --role=mosaic_content < mosaic-content.dump
docker compose -p mosaic-restore --env-file /path/to/restore.env -f docker-compose.cms.yml run -T --rm --no-deps --user 0 --entrypoint tar core -C /data/media -xf - < mosaic-media.tar
docker compose -p mosaic-restore --env-file /path/to/restore.env -f docker-compose.cms.yml up -d --wait
```

Restore remote media to its corresponding private bucket and preserve each configured local root
or provider connection. Recheck administrator login, published content, authorized and private media,
and nondefault storage connections before accepting traffic.

### External PostgreSQL

Prepare two logical databases on one PostgreSQL instance with separate owners and grant each login
access to only its own database. Configure the connection and content secret shown in the
[Core environment template](../deploy/entrypoint/core.env.example). Use Compose 2.24.4 or later for
the external override syntax.

```sh
MOSAIC_STACK_DATABASE=external deploy/stack.sh up
```

## Runtime addresses and configuration

Public HTTPS in a direct Compose deployment comes from a reverse proxy. The default orchestration
exposes no 80/443 listener and manages no certificates; applications are reached through these
upstreams:

| Service | Container port | Upstream on the same host | Public example |
| --- | --- | --- | --- |
| Portal | 8086 | `http://127.0.0.1:8086` | `https://site.example.com` |
| Admin | 8090 | `http://127.0.0.1:8090` | `https://admin.example.com` |
| Core | 8084 | `http://127.0.0.1:8084` | no public domain needed (not proxied) |

Open 443 publicly; enable 80 for the proxy's HTTP redirect and certificate validation. Ports
8084/8086/8090 bind to host loopback only. Core needs no public domain — the proxy forwards
Portal and Admin. If the reverse proxy itself runs in a container, attach it to the same Compose
network and use `http://portal:8086` and `http://admin:8090` as upstreams.

Point both domains at the server and set these non-secret addresses in `.env` (values are
examples; the required secrets above stay as in the production template):

```dotenv
SITE_PUBLIC_URL=https://site.example.com
SITE_DOMAIN=https://admin.example.com
MOSAIC_ADMIN_PUBLIC_URL=https://admin.example.com
MOSAIC_PORTAL_PUBLIC_URL=https://site.example.com
MOSAIC_AUTH_PUBLIC_ORIGIN=https://site.example.com
MOSAIC_OAUTH_ISSUER=https://site.example.com
MOSAIC_MCP_RESOURCE_URL=https://site.example.com/mcp
MOSAIC_OAUTH_JWKS_PATH=/data/identities/oauth/jwks.json
MOSAIC_OAUTH_INTERACTION_COOKIE_DOMAIN=example.com
```

| Key | Purpose |
| --- | --- |
| `MOSAIC_ADMIN_PUBLIC_URL` | Canonical origin the browser actually uses for the console; write requests and security cookies depend on it |
| `MOSAIC_PORTAL_PUBLIC_URL` | Lets the console build authorized preview links at runtime, without rebuilding images when addresses change |
| `SITE_PUBLIC_URL` | Public site address; keep the real domain maintained in site configuration after deploy |
| `SITE_DOMAIN` | Admin public origin used by Core; keep it identical to `MOSAIC_ADMIN_PUBLIC_URL` |
| `MOSAIC_AUTH_PUBLIC_ORIGIN` | Compose input forwarded to Core's `AUTH_PUBLIC_ORIGIN`; use the Portal public origin |
| `MOSAIC_OAUTH_ISSUER` / `MOSAIC_MCP_RESOURCE_URL` | Required stable OAuth issuer and MCP resource identifier. Use the Portal public origin and its `/mcp` URL; production startup fails when either is absent |
| `MOSAIC_OAUTH_JWKS_PATH` | OAuth signing key path inside the persistent `oauth-identity` volume; keep it stable across Core recreation |
| `MOSAIC_OAUTH_INTERACTION_COOKIE_DOMAIN` | Required when Portal and Admin use different hostnames. Set their narrowest shared parent (for example `example.com`); it scopes only the short-lived signed interaction cookie, never access/refresh tokens. Production startup fails if the hostnames differ and this is absent or invalid |
| `MOSAIC_PORTAL_TRUST_PROXY` | Trust forwarded client IP only at the Portal ingress. Keep `true` behind Traefik; use `false` only for a direct public Portal with no trusted proxy |
| `MOSAIC_MCP_UPSTREAM_TIMEOUT_MS` | Portal → Core MCP inactivity timeout (default 120000). Long writes must be queried for their actual state before retrying |
| `STORAGE_PROVIDER` / `STORAGE_DATA_DIR` | Bootstrap provider for an empty instance (default `local`) and the persistent media directory; existing policy is never overridden by the environment |
| `MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY` | Required for remotely hosted connections: independent, stable 32 random bytes, Base64-encoded. Not needed for pure `local` |
| `MOSAIC_STORAGE_ALLOWED_ENDPOINTS` / `MOSAIC_STORAGE_LOCAL_ROOTS` | Exact allow-list of custom endpoints and the `rootId` → absolute persistent directory map; changes require a restart — see [STORAGE](STORAGE.md) |
| `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_DATABASE`, `POSTGRES_USERNAME`, `POSTGRES_PASSWORD` | Platform connection when using external PostgreSQL |
| `MOSAIC_CONTENT_POSTGRES_URL`, `MOSAIC_CONTENT_SECRET` | Content connection and its independent stable secret when using external PostgreSQL |
| `CACHE_PROVIDER` / `AUTH_STATE_PROVIDER` | Defaults `memory` / `database`; choose Redis independently — see [CACHE](CACHE.md) |
| `MOSAIC_PREVIEW_SECRET` | Preview-signature secret shared by Core and the console |

Compose maps `MOSAIC_AUTH_PUBLIC_ORIGIN` onto Core's `AUTH_PUBLIC_ORIGIN`. Browser API calls,
public images and external SDKs all go through `https://site.example.com/api`, so a third API
domain is unnecessary. The first-install entry point is `https://admin.example.com/setup`.

`MOSAIC_BIND_HOST`, `MOSAIC_CORE_PORT`, `MOSAIC_PORTAL_PORT` and `MOSAIC_ADMIN_PORT` control the
host bind address and ports. Loopback defaults suit local evaluation or a same-host reverse proxy;
use the template's `localhost` URLs for local auth, keep Secure cookies for production site
sessions, and use HTTPS on real domains — cookie behaviour over plain HTTP on an IP address is not
a supported authentication claim. For public HTTPS, set both public URL keys, `SITE_PUBLIC_URL`
and `MOSAIC_AUTH_PUBLIC_ORIGIN`, and maintain the real addresses in site/auth configuration. The
default MF browser entry is fixed from `SITE_PUBLIC_URL` at first registration; changing domains
later means updating the public entries in the console's MF list and restarting Portal/Notes —
deployment defaults never overwrite an existing choice.

Cloud authentication, reverse-proxy HTTPS, callback URLs, multi-host setups and additional storage
are accepted per deployment. The partner, marketing and order businesses are not open, are not
registered by default, and are not required configuration for this installation.

## Still to verify before a release

The full scenario suite for one final candidate, public domains/HTTPS with public materials, the
source/history/production dependency review and the correspondence of release assets all remain to
be completed. Recover a content and platform database pair before switching any public installation.
