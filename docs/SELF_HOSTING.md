# Self-hosting Mosaic Base

Build and run the default Mosaic Base installation from source — no published images required.
This guide covers the default CMS stack, installation, first-run setup, optional add-ons, and the
configuration contract for domains and ports.

**Verified combination:** Linux arm64, Node 22, SQLite persistence, local media storage and
database-backed auth state. Redis 7.4.11 is an optional add-on; MySQL and cloud object storage are
separate optional combinations. Scope and evidence live in the
[overall status table](PUBLIC_BUILD_REQUIREMENTS.md) (Chinese). No release tag, published image or
public demo exists yet, so public HTTPS and a final same-version candidate still need their own
verification.

## Default stack and support boundary

[CMS Compose](../docker-compose.cms.yml) defines three services and no Redis:

| Service | Role | Host port |
| --- | --- | --- |
| Core | Platform API, Gateway, migrations, health | 8084 |
| Portal | Public site entry, SSR | 8086 |
| Admin | Management console | 8090 |

The host binds all three ports to loopback by default: Core answers local probes and same-host
consumers, while browsers reach only Portal and Admin. The root [Dockerfile](../Dockerfile)
provides the `core`, `portal` and `admin` targets plus the optional `notes` and `cache` targets;
`cache` is Redis 7.4.11 (Alpine packages refreshed at build time, upstream `redis` user, Redis
license unchanged).

- **Database:** SQLite on the `sqlite-data` volume, file `/data/sqlite/optimus.db`.
- **Media:** local filesystem on the `media-data` volume, directory `/data/media`.
- **Cache:** in-process memory. **Auth state:** database, stored inside SQLite. Logs go to the
  `core-logs` volume. Redis is opt-in — see [CACHE](CACHE.md).
- **Service identity:** Core writes only its own derived keys into each consumer's read-only
  identity volume; `site-identity` never carries the platform master key or the Notes identity.
  The service catalog stores no secrets.
- **Not part of the default stack:** MySQL, RustFS/cloud object storage, Better Auth, and the
  partner/marketing/order services. Storage variables, Compose overlays and their acceptance
  boundaries are in [STORAGE](STORAGE.md).
- An Alpine base image is not evidence that every CPU platform works. There is no agreed resource
  floor or cross-architecture support claim; release notes only promise combinations that were
  actually run.

## Install

You need Git, Docker Engine with Compose v2, and access to this repository. The repository is not
public yet and no prebuilt images are published, so every path below builds from source. Work in a
fresh directory and record the commit you deployed. For production, generate independent values
for every required secret and set real domains/origins.

```sh
git clone https://github.com/Morphicai/morphixai-cms.git mosaic-base
cd mosaic-base
cp .env.cms.example .env
# Fill in the required values and real access URLs in a protected local editor
docker compose -f docker-compose.cms.yml up -d --build
docker compose -f docker-compose.cms.yml ps
```

Required configuration comes from the production template
[.env.cms.example](../.env.cms.example):

| Key | Contract |
| --- | --- |
| `JWT_SECRET` | Independent random secret for platform sessions |
| `CLIENT_USER_JWT_SECRET` | Independent random secret for client-side sessions |
| `CRYPTO_SECRET` | Independent random secret used for encryption |
| `SERVICE_TOKEN_SECRET` | Independent random secret for service identity tokens |
| `OPTIMUS_INTERNAL_CALL_SECRET` | Independent random secret for internal service calls |
| `AUTH_SECRET_ENCRYPTION_KEY` | 32 random bytes, Base64-encoded; must stay stable across restarts and rebuilds |
| `AUTH_IDENTIFIER_LOOKUP_KEY` | 32 random bytes, Base64-encoded; must stay stable across restarts and rebuilds |
| `MOSAIC_PREVIEW_SECRET` | Independent random secret shared by Core and Admin for preview signatures |

Generate a separate value for each key. Never commit a filled `.env`, never print its values into
logs or agent transcripts, and do not run `docker compose config`, which expands secrets. To inject
the file into the tooling instead, run
`mx-env run --no-global -f .env -- docker compose -f docker-compose.cms.yml up -d --build`.
Full rules are in [ENVIRONMENT](ENVIRONMENT.md) and [AUTH_ARCHITECTURE](AUTH_ARCHITECTURE.md).

### What the first boot does

- Core seeds the default site's MF/application mapping on first start: missing entries are
  created, while saved module selections, enable/disable states and service configuration are kept.
  Node bundles are served from Core's private `/_mosaic/mf/node/{producer}/` routes and browser
  bundles from Portal's `/mf/{producer}/` routes — no separate artifact service. Set
  `MOSAIC_DEFAULT_COMPOSITION=false` to manage composition yourself; custom app IDs and owners must
  be registered explicitly and come with their own dedicated identity.
- Core runs TypeORM version migrations before listening, with `DB_SYNCHRONIZE=false`. Portal and
  Admin wait for Core to become healthy.
- Core's health check verifies database connectivity and API status, so a fresh, not-yet-installed
  instance is still healthy. Frontend health only means the page-serving process responds;
  business behaviour and permissions are verified separately.
- Portal reads the public path-pattern registry from an internal zone directory and still
  authenticates with the `OPTIMUS_INTERNAL_CALL_SECRET` protocol. Selected Node MF configuration is
  checked against the caller's own service identity, an explicit `shell-config:read` grant and the
  application owner — the platform master key is never handed to Portal.
- The environment is pinned to `production`; `TEST_MODE` and deferred backups stay off. Portal and
  Admin can report liveness before Setup. A site keeps the configuration it last read successfully;
  a failure before Setup is not cached as a permanent broken state.

### One-command lifecycle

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

New systems ship with English UI copy; the site defaults to `en-US` with `zh-CN` enabled. The
Setup site name is written into the English copy — maintain Chinese names and descriptions
separately. Chinese and English welcome articles are stored and published independently; existing
custom site languages and content are left untouched.

Admin session state persists in the current database, so Redis is not required. Each login creates
its own session; "sign out here" and "sign out everywhere" revoke server-side. Temporary
passwords only allow a time-limited first password change — endpoints and recovery commands are in
[ADMIN_LOGIN](ADMIN_LOGIN.md). After an upgrade, old admin JWTs without a `sid` are invalid;
simply log in again. No business data is cleaned up. Keep the database volume and the original
deployment secrets if you want sessions to remain valid after a rebuild.

## Content and media smoke test

Create a category and an article in the console, fill in title and body, pick the language, upload
a real image and set it as cover or inline illustration. Save a draft and authorize a preview;
after publishing, visitors reach the article through the content SDK, and — with the optional
`zone-content` business registered (see [optional businesses](../examples/zone-businesses/README.md);
it is not part of the default CMS compose) — at `/{language}/blog/{slug}`. If only Chinese is
published first, English should return 404; once both translations are published each is readable
on its own.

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

## Optional: the zone businesses (blog, docs, marketing pages)

The default site ships only the shell pages (home/auth/profile/404). The blog, docs and demos
(`zone-content`) and the marketing pages (`zone-marketing`) are optional zone businesses with
their own images. Add the [zones Compose overlay](../docker-compose.zones.yml):

```sh
docker compose -f docker-compose.cms.yml -f docker-compose.zones.yml up -d --build
```

Setting `MOSAIC_ZONE_CONTENT_BASE_URL`/`MOSAIC_ZONE_MARKETING_BASE_URL` on Core (the overlay does
this) makes the default composition register the 13 zone catalog rows — the single source is
`zoneRows()` in [deploy/runtime/composition.mjs](../deploy/runtime/composition.mjs), shared with
the [zone provisioning recipe](../examples/zone-businesses/README.md) — plus one application
mapping per zone. Core derives each zone's service identity into its bootstrap identity
directory; the overlay's read-only `zone-*-identity` volumes deliver only each zone's own
identity to its container, the same protocol as Notes. The zones listen on 8108/8112 inside the
container only — Portal dispatches `/blog`, `/docs`, `/products` and the other registered
patterns to them, and the navigation entries appear from catalog data. Disabling a row in
console service governance removes both its dispatch and its menu entry; no redeploy is needed.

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

Named volumes are designed to keep the database and media across container rebuilds. Past container
acceptance rebuilt with the volumes kept and re-checked original-image SHA256, draft/published
isolation, auth, dictionary, site and admin/client identities; your own candidate must re-verify
this for future versions.

Full backup and cross-instance restore are explicitly deferred. Do not describe packing a single
database volume as a whole-site recovery plan — each class of persistent data and secret needs its
own rehearsed recovery procedure.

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
```

| Key | Purpose |
| --- | --- |
| `MOSAIC_ADMIN_PUBLIC_URL` | Canonical origin the browser actually uses for the console; write requests and security cookies depend on it |
| `MOSAIC_PORTAL_PUBLIC_URL` | Lets the console build authorized preview links at runtime, without rebuilding images when addresses change |
| `SITE_PUBLIC_URL` | Public site address; keep the real domain maintained in site configuration after deploy |
| `SITE_DOMAIN` | Admin public origin used by Core; keep it identical to `MOSAIC_ADMIN_PUBLIC_URL` |
| `MOSAIC_AUTH_PUBLIC_ORIGIN` | Compose input forwarded to Core's `AUTH_PUBLIC_ORIGIN`; use the Portal public origin |
| `STORAGE_PROVIDER` / `STORAGE_DATA_DIR` | Bootstrap provider for an empty instance (default `local`) and the persistent media directory; existing policy is never overridden by the environment |
| `MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY` | Required for remotely hosted connections: independent, stable 32 random bytes, Base64-encoded. Not needed for pure `local` |
| `MOSAIC_STORAGE_ALLOWED_ENDPOINTS` / `MOSAIC_STORAGE_LOCAL_ROOTS` | Exact allow-list of custom endpoints and the `rootId` → absolute persistent directory map; changes require a restart — see [STORAGE](STORAGE.md) |
| `SQLITE_DATABASE_PATH` | Path of the current SQLite file |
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
be completed. A passing local container path is not a public release, and full cross-instance
backup/restore stays deferred.
