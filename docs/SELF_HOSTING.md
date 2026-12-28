# Self-hosting Mosaic Base

Choose a runtime, complete Setup, then configure HTTPS and backups before putting the instance on a public domain.

## Deployment modes at a glance

| Use case | Start here | Database |
| --- | --- | --- |
| One host or local evaluation | [Single image quick start](../README.md#quick-start--run-it) | SQLite for platform data and bundled PostgreSQL for content |
| Independent services or external PostgreSQL | [Compose install](#image-based-compose) | Bundled PostgreSQL by default, with separate platform and content databases |
| Editing source | [Local development](ENVIRONMENT.md#local-startup) | SQLite or a configured PostgreSQL instance |

## Default stack and support boundary

The all-in-one image runs Core, Portal, Admin and the default site. Keep `/data` for databases, media and generated secrets. The built-in PostgreSQL instance is part of this launch mode. Use Compose if you need an external database.

The [default Compose stack](../docker-compose.cms.yml) runs separate Core, Portal, Admin, default site and PostgreSQL containers. Blog is an [optional overlay](../packages/zone-content/README.md). Both modes use local media storage and database-backed auth by default. See [Infrastructure](INFRASTRUCTURE.md) for database combinations, [Storage](STORAGE.md) for object storage and [Cache](CACHE.md) for optional Redis.

## Install

Go to the [quick start](../README.md#quick-start--run-it) to run the single image with Docker. For local Compose, use Docker Compose v2 and Node.js 22.

### Deploy Mosaic Base to Coolify

To deploy a business app from Mosaic into Coolify, follow the [application deployment guide](DEPLOY_APPLICATION_GUIDE.md) (Chinese).

#### Single image on Coolify

1. In Coolify, create a **Docker Image** application from `ghcr.io/morphicai/mosaic`. Select a verified tag or digest.
2. Mount a persistent volume at `/data`. Route the site domain to container port `8086` and the Admin domain to `8090`. Enable HTTPS.
3. Set the public addresses in Coolify. Use sibling hostnames under the same parent domain for browser OAuth.

   ```dotenv
   SITE_PUBLIC_URL=https://cms.example.com
   MOSAIC_ADMIN_PUBLIC_URL=https://cms-admin.example.com
   MOSAIC_OAUTH_ISSUER=https://cms.example.com
   MOSAIC_MCP_RESOURCE_URL=https://cms.example.com/mcp
   MOSAIC_OAUTH_INTERACTION_COOKIE_DOMAIN=example.com
   ```

4. Deploy and open `https://cms-admin.example.com/setup`.

#### Multi-container on Coolify

Use a **Docker Compose** application with [the CMS stack](../docker-compose.cms.yml) followed by [the image override](../docker-compose.image.yml) from the matching source revision. Set `MOSAIC_IMAGE_TAG` to the selected tag. Configure the [environment template](../.env.cms.example) through Coolify's protected environment editor, keep the named volumes and use the same HTTPS and OAuth settings as above.

An existing CMS and Blog Compose installation can use the [shared-image overlay](../docker-compose.single-image.yml) to replace the application images while keeping its database, volumes and service addresses. Use the existing Compose files and a pinned image reference.

```sh
MOSAIC_APPLICATION_IMAGE="$MOSAIC_RELEASE_IMAGE" \
  docker compose -f docker-compose.cms.yml -f docker-compose.content.yml \
    -f docker-compose.single-image.yml up -d --no-build
```

Set `MOSAIC_RELEASE_IMAGE` to the image reference and `MOSAIC_CONTENT_BLOG_CATEGORY` to your category code.

### Image-based Compose

```sh
git clone https://github.com/Morphicai/MosaicBase.git mosaic-base
cd mosaic-base
MOSAIC_STACK_IMAGES=1 deploy/stack.sh
```

The launcher generates a private `.env`, pulls the images and waits for health. By default it uses `latest`. For a reproducible installation, choose a matching source revision and set `MOSAIC_IMAGE_TAG` to its published version (without the Git tag's `v`) or `sha-<12>`. Keep the generated secrets across upgrades. Fill in the [production addresses](#runtime-addresses-and-configuration) before exposing the stack.

### From source

In the checkout run `deploy/stack.sh` to build and start Compose. Use [local development](ENVIRONMENT.md#local-startup) for the source processes and [deploy toolkit](../deploy/README.md) for logs, probes and startup commands.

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

Open [Admin Setup](http://localhost:8090/setup) using the hostname configured for your install. Enter a site name and create the administrator account. Then sign in with that account and open [the site](http://localhost:8086). See [Admin login](ADMIN_LOGIN.md) for challenges and account recovery.

To customize the homepage, open **Site Settings → Default homepage**. You can set the heading, description, button and image by language.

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

## Publish your first article

Use a build with the current content setup. In Admin, create an article, select an existing category or create one, and save a draft. Use preview to check it, then publish. To show it on `/blog`, use the category configured for your Blog. If category creation returns `CONTENT_SITE_NOT_INITIALIZED` on an older single image, check its [release scope](../README.md#status--limitations).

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

## Add Blog

[Install Content Blog](../packages/zone-content/README.md) on Compose, or use an all-in-one build that includes it. Bundled Blog uses the `blog` category by default. Set `MOSAIC_CONTENT_BLOG_CATEGORY` to use another existing category. Check the source revision when choosing an image tag.

## Optional: Feishu as an admin identity source

The console can use a Feishu enterprise self-built application as an identity source: a
super-admin sends an invitation by email, the invitee authorizes through Feishu to activate the
account and then signs in with SSO. Setup steps (application creation, scopes, redirect
whitelist, directory-email prerequisites and trusted-origin registration) are in
[ADMIN_LOGIN](ADMIN_LOGIN.md); in production the redirect whitelist must use Core's public HTTPS
origin.

## Persistence, stop, and recovery

For the single image, stop the container before backing up its entire `/data` volume. Preserve this volume when recreating the container, and restore it with the matching image version.

For Compose, use the same Compose files and project name for stop and restart.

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
| `MOSAIC_PORTAL_TRUST_PROXY` | Trust forwarded client IP and the external protocol when Portal is reachable only through an ingress that overwrites those headers |
| `MOSAIC_MCP_UPSTREAM_TIMEOUT_MS` | Portal → Core MCP inactivity timeout (default 120000). Long writes must be queried for their actual state before retrying |
| `STORAGE_PROVIDER` / `STORAGE_DATA_DIR` | Bootstrap provider for an empty instance (default `local`) and the persistent media directory; existing policy is never overridden by the environment |
| `MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY` | Required for remotely hosted connections: independent, stable 32 random bytes, Base64-encoded. Not needed for pure `local` |
| `MOSAIC_STORAGE_ALLOWED_ENDPOINTS` / `MOSAIC_STORAGE_LOCAL_ROOTS` | Exact allow-list of custom endpoints and the `rootId` → absolute persistent directory map; changes require a restart — see [STORAGE](STORAGE.md) |
| `REMOTE_ENDPOINT_ALLOWED_PORTS` | Comma-separated per-instance grants for non-standard repository-provider/Target onboarding ports, as `host:port` (for example `git.example.com:8443`). Standard ports 80/443 need no grant; private networks still need their own CIDR allowlist and HTTP needs the development exception. Changes require a restart |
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

### Multiple public domains on one Portal

Point each public HTTPS origin at the same Portal and configure the ingress to keep the original `Host` and overwrite `X-Forwarded-Proto`. Behind that ingress, set `MOSAIC_PORTAL_TRUST_PROXY=true` and `MOSAIC_PORTAL_MULTI_DOMAIN=true`. Give Portal and Core the same private `MOSAIC_PORTAL_ROUTING_SECRET`. `MOSAIC_PORTAL_PUBLIC_URL` identifies the existing primary origin. Health probes use the Portal's private container address or loopback.

1. The application developer registers the page entry and its assets through the existing service directory. With the explicit `portal-domain:request` grant, the service can submit an application to `POST /api/manage/portal-domains/self/requests` with `origin`, `expectedVersion` and a `mapping` containing `kind`, `path` and `zoneKey`. The service identity must own the entry.
2. The administrator opens **Service management → Domain mappings**. Select the default application and any additional page or asset entries. Preview and publish the configuration or approve an application. To serve Blog at the domain root, select its existing `/blog/*` entry as the default and mount the existing Content asset entry at `/content-static`.
3. Enable the capabilities required by that site. `assets` includes existing public media reads, and `locale` includes the public site dictionary. Add exact public GET and HEAD endpoints under `publicReads` where a page needs an already registered business API. For a public shop, these are the configured application's catalogue reads. OAuth, buyer sessions and provider callbacks each require their existing application and Origin configuration.
4. Verify the homepage, a deep link and application assets from the new origin. Disable the entire origin or restore an eligible revision from **History**. Disabling a single mount retains a failed route until a later publication removes that entry.

Advanced rules accept `aliases`, `protectedPaths` and `publicReads`. An alias specifies `path`, whether the match is `exact`, and the target `origin` and `destination`. An exact alias can point to an approved page on the deployment's primary Origin. Use it for shared menu links that open a primary-site page from a mapped domain. Add a `query` allowlist for public parameters. Enter existing callback path prefixes in `protectedPaths` to preserve their original routing.

If a root-mounted application must also accept links with its original prefix, add an explicit page mount for that prefix, select the same approved entry, and enable **Keep original path**. For example, a Shop host can serve both `/orders` and `/shop/orders`. An exact alias from `/shop` to `/` can preserve the public `app` and `product` parameters. A Blog prefix alias from `/blog` to `/` can preserve article paths and the public search parameters `q` and `page`. Requests with other parameters still use the explicit mount. On a test deployment, verify the original main-domain URL, both paths on the mapped host, a page with query parameters, and the scripts and styles referenced by each page. Shop login, checkout and payment returns use the approved shop Origin.

## Release and support status

See the [acceptance status](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度) (Chinese) and [release guide](RELEASING.md).
