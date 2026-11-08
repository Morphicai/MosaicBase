# Mosaic Notes: an independent application

A small application with its **own SQLite file and versioned migration**, public server-rendered notes, private user CRUD, a published-only API, and administration embedded in Mosaic Base. Its browser and Node hosts consume selected SDKs through Shell/MF and own their data; it never imports Core entities or opens the platform database.

This example requires Node22.13+ with the experimental `node:sqlite` API (verified locally on22.22.1). It is a single-process reference, not a multi-node database or a production capacity promise. The default platform runtime support remains documented separately.

## Start

From the repository root, install workspace dependencies, then build Core, the Shell/Auth/content MF producers, ServerSDK and permission packages using the [reference site prerequisites](../../packages/mosaic-site/README.md). Build this application with `pnpm --filter @mosaic-base/notes-example build`. Register the entries and MF mappings below before using its pages. Run `mx-env run --no-global -- pnpm --filter @mosaic-base/notes-example start` with these values configured through your protected environment editor:

| Key | Purpose |
| --- | --- |
| `MOSAIC_NOTES_API_URL` | Server-only platform API base, default `http://localhost:8084/api` |
| `MOSAIC_NOTES_IDENTITY_SECRET` | This application's dedicated derived service secret; required, never the platform master |
| `MOSAIC_NOTES_SERVICE_KEY` | Directory service key, default `mosaic-notes` |
| `MOSAIC_NOTES_SCOPE` | Public page/API scope, default `notes` |
| `MOSAIC_NOTES_DATABASE_PATH` | This application's durable SQLite file, default `./data/notes.sqlite` relative to application cwd |
| `MOSAIC_NOTES_AUTH_REALM` | Auth realm, default `default-client`; use the same realm in the main site |
| `MOSAIC_NOTES_IDENTITY_SECRET_FILE` | Alternative dedicated read-only identity file used by Compose; never a shared master key |
| `MOSAIC_NOTES_LISTEN_HOST` | Default loopback; container deployment explicitly selects `0.0.0.0` |
| `PORT` | Internal listening port, default8186 |

Keys/scopes accept lowercase slugs up to44 characters so an `-admin` entry fits the platform50-character bound. See [key distribution](../../docs/THIRD_PARTY_ONBOARDING.md#how-the-keys-are-delivered). Keep the internal port private; the example listens on loopback. Health, manifest and idempotent schema-install endpoints are infrastructure endpoints, not public business APIs. For the optional container deployment use [the Notes Compose overlay](../../docker-compose.notes.yml): Core creates its initial mappings and serves Node artifacts on the private network; Notes keeps its own data and dedicated identity volumes. The current install protocol has no remote installer identity; do not expose these endpoints by publishing the raw port.

## Register two entries for one application

The current registry has one entry type per row. Register the public Zone and its separate administration entry, both targeting the same service. No Core business route edits are needed.

```json
{
  "key":"mosaic-notes","name":"Mosaic Notes","baseUrl":"http://127.0.0.1:8186",
  "scope":"notes","entryType":"zone","pathPattern":"/notes/*","enabled":true,
  "healthPath":"/health","trustLevel":"third-party","grants":["auth:introspect","shell-config:read"],
  "gatewayTargets":{
    "page":{"serviceKey":"mosaic-notes","basePath":""},
    "publicApi":{"serviceKey":"mosaic-notes","basePath":"/public"},
    "internal":{"serviceKey":"mosaic-notes","basePath":""}
  }
}
```

```json
{
  "key":"mosaic-notes-admin","name":"Notes administration","baseUrl":"http://127.0.0.1:8186/manage",
  "scope":"notes-admin","entryType":"embed","embedUrl":"http://127.0.0.1:8186/manage/",
  "menuTitle":"Notes","permCode":"mosaic-notes:notes:read","enabled":true,
  "healthPath":"/health","trustLevel":"third-party","grants":[],
  "gatewayTargets":{"admin":{"serviceKey":"mosaic-notes","basePath":"/manage"}}
}
```

Use the actual protected service management API or `/services` editor. These addresses describe the example's local runtime, not public browser URLs. Review the actual root and `/manage` manifests in Administration; grant the owner service `auth:introspect` and `shell-config:read` and operators only the required `mosaic-notes:notes:read/write` permissions. The application verifies signed Gateway Plane/audience plus the actual delegated identity on every management API call. Read permission does not grant write permission.

The public URL is Portal's `/notes`; published data is `/api/notes/notes`. The private UI is `/notes/mine` or `/notes/mine/:id`; its authenticated API is `/api/notes/mine` or `/api/notes/mine/:id`. The administration URL is `/embed/mosaic-notes-admin`. The Portal discovers Zone entries with its current60-second TTL; restarting Portal or waiting for the next directory refresh makes a newly registered prefix visible. Once forwarded, each Gateway request checks current enablement, so a cached page route cannot bypass application disablement.

## Select the Shell and MF capabilities

In the MF/application editor register this application ID as the owner service key (`mosaic-notes` by default), with that service as owner. Configure both browser and Node selections; an entry and an application mapping are separate from service registration.

| Capability | Producer / expose | Target |
| --- | --- | --- |
| Shell entry | shell / `./runtime` | browser and Node |
| `platform.http` | shell / `./http` | browser and Node |
| `platform.storage` | shell / `./storage` | browser, optional |
| `auth.client` | auth / `./sdk` | browser and Node |
| `site.config` | content / `./site` | browser and Node |
| `i18n.messages` | content / `./sdk` | browser and Node |
| `notes.personal` | notes / `./sdk` | browser and Node |

Browser entries use the public application path, for example `https://site.example/notes/mf/notes/mf-manifest.json`; replace `notes` after `mf/` with `shell`, `auth` or `content` for the other producers. Notes serves only browser distributions through this route. Its application bundle is `/notes/assets/notes.js`.

Node entries use an internal artifact origin. For local development `node examples/mosaic-shell/scripts/serve-node-mf.mjs` serves the built distributions on loopback and prints its dynamic origin; it includes `/mf/notes/mf-manifest.json`, `/mf/shell/…`, `/mf/auth/…` and `/mf/i18n/…` for content. Node artifacts are never exposed through the public Zone. Private-page CSP admits the selected browser manifest origins; a separate chunk CDN must also be allowed explicitly by the application. The standard container delivery uses Core’s private `/_mosaic/mf/node/` paths. The local helper is not a required production service.

A process selects its Node configuration and the matching safe browser projection on first use. New requests get fresh Shell/SDK instances and request-local access credentials. Restart Notes to adopt saved Node mappings; no version checks, implicit SDK fallback or live replacement is performed.

Other consumers can map the business SDK to `notes.personal` and use it like an ordinary object. The workspace package supplies types, not a second runtime implementation:

```ts
import type {} from '@mosaic-base/notes-example';
// shell is the current application's initialized Shell.
const notes = await shell.getSdk('notes.personal');
const created = await notes.create({ title: 'My note', body: 'Private content' });
await notes.update(created.id, { title: 'Updated', body: 'Saved content' });
await notes.remove(created.id);
```

The host explicitly supplies `capabilityOptions['notes.personal'] = { scope: 'notes' }`. Browser policy for this capability is `credentials: 'same-origin'`; a server consumer forwards only the current request's access Cookie to this capability. These settings are not authority: the backend independently verifies the selected realm and derives the user from the actual session.

## Behavior and data

Create drafts, edit, publish/unpublish and delete in the embedded administration. Only published records enter the public HTML/API. UI writes use service-scoped identity; requests have a15-second timeout, locked pending inputs, preserved failed input and reload. The backend validates input/size, binds SQL parameters, escapes public HTML and denies direct business requests or the wrong Gateway Plane.

Public page branding uses the selected `site.config` MF. Optional managed text uses the `notes` namespace and relative key `heading`; built-in English/Chinese is used if absent. The published list is server HTML without executable app scripts; private pages include their own Shell bootstrap and application bundle. Both remain a same-origin Zone, not a third-party sandbox. The admin entry follows the existing opaque iframe isolation and receives live theme/locale/token renewal through `admin-embed`.

The application owns migration version2 via SQLite `user_version`. Version1 is the existing administrator-managed publication table; version2 creates a separate `user_notes` table indexed by realm/user/id. No existing record is assigned to a made-up user, and no Core schema or data is changed. Startup and repeated installation preserve existing records.

Private users create/read/update/delete their own notes. Every operation constrains the verified realm and stable platform `userId`; another user's ID returns404, anonymous access returns401, and ownership or publication fields in input are rejected. Private notes never appear in the publication table, public HTML, published API or admin publication list. Only the separate administrator workflow publishes content.

Anonymous private-page access goes through `/auth?redirect=…` and returns to the same safe path/query after login. Portal renews expired access at its writable GET/HEAD boundary; Gateway removes refresh/admin Cookies before Notes receives the request. APIs do not implicitly refresh or replay writes. Browser identity invalidation hides private content, retires the old Shell, and rechecks the platform; logout in another tab also revokes subsequent backend access. Missing records return404, application failure returns502/503, and disabling the owner service closes existing page/API/asset/admin routes without deleting data.

Use `?locale=en-US` or `?locale=zh-CN` when entering Notes, preserve it on app links, and return through the matching `/{locale}` home. Theme follows the reference site's existing public `optimus-theme` preference key (`light`, `dark`, `auto`); this is a preference protocol, not a credential store. Zone navigation starts a new document/runtime and does not share a parent React context. Keep its database directory with the application deployment. Stopping or removing a directory entry does not delete this file. Full backups/multi-node operation are outside this reference.

Run `pnpm --filter @mosaic-base/notes-example test`, then `node examples/mosaic-notes/acceptance.mjs` after the prerequisite production builds. The latter uses real Core, Portal/reference site, MF producers and browser users to verify private CRUD/SSR/authorization/renewal/restarts/failure/disable. Evidence is written to the ignored `examples/mosaic-notes/artifacts/p5` directory. No experience database or private environment file is read. The isolated platform/browser integration is `MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PHASE=app MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs`; build Core before this command. It creates its own platform and application databases, ports and secrets, and never writes an existing site.
