# Mosaic Notes: an independent application

A small application with its **own SQLite file and versioned migration**, public server-rendered notes, private user CRUD, a published-only API, and administration embedded in Mosaic Base. Its browser and Node hosts consume selected SDKs through Shell/MF and own their data; it never imports Core entities or opens the platform database.

This example requires Node22.13+ with the experimental `node:sqlite` API (verified locally on22.22.1). It is a single-process reference, not a multi-node database or a production capacity promise. The default platform runtime support remains documented separately.

## Start

From the repository root, install workspace dependencies, then build Core, the Shell/Auth/content MF producers, ServerSDK and permission packages using the [default site prerequisites](../../packages/default-site/README.md). Build this application with `pnpm --filter @mosaic-base/notes-example build`. Register the private origin, approve its declaration, and activate the discovered MF package as described below. Run `mx-env run --no-global -- pnpm --filter @mosaic-base/notes-example start` with these values configured through your protected environment editor:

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
| `PORT` | Internal listening port, default 8186 |
| `MOSAIC_MF_CREDENTIAL` | Node consumption credential for the Notes capability |

Keys/scopes accept lowercase slugs up to44 characters so an `-admin` entry fits the platform50-character bound. See [key distribution](../../docs/THIRD_PARTY_ONBOARDING.md#how-the-keys-are-delivered). Keep the internal port private; the example listens on loopback. Health, manifest and idempotent schema-install endpoints are infrastructure endpoints, not public business APIs. For the optional container deployment use [the Notes Compose overlay](../../docker-compose.notes.yml): Notes keeps its own data and dedicated identity volumes. Set up the MF release and Node grant separately before using private pages. The current install protocol has no remote installer identity; do not expose these endpoints by publishing the raw port.

## Discover and approve the application

Build from [app.mosaic.mjs](app.mosaic.mjs). Open **Services → Add application**
and enter an origin reachable by Core, for example
`http://127.0.0.1:8186` for two local processes or `http://notes:8186` in
Compose. Mosaic discovers `mosaic-notes` from the declaration. Check the three candidate entries and
approve the requested `auth:introspect` and `shell-config:read` grants.
Approve `mosaic-notes:notes:read` and `mosaic-notes:notes:write` separately for
the operators who use the embedded admin page.

To activate the ESMApp workspace, register Notes through a deployment target
that verifies the running release. In **Services**, a super administrator
can approve its admin entry for same-origin execution for that release.
Approve each new deployment separately. The standard approved entry supports
iframe, including explicit recovery during release review. Notes stores
content-addressed assets alongside its database so older open tabs can read
the files referenced by their release during an update or rollback.

The public entry is `/notes`, with `/api/notes/notes` for published data.
The private UI and API use `/notes/mine` and `/api/notes/mine`. Open the
approved administration entry from the Admin navigation. Portal caches route
discovery for up to 60 seconds; Gateway checks enablement on requests.

## Select the Shell and MF capabilities

Notes provides `app.mosaic-notes.personal` from the producer
`app.mosaic-notes.sdk`, exposing `./personal` in both runtimes. The capability
description and targets appear automatically in the application details. After
approving integration, Core automatically discovers the package under
`app.mosaic-notes`. Select the verified release in the [MF registry](../../docs/MF_REGISTRY.md)
to enable Browser and Node together. Only external Node hosts loading that private
SDK need a separate consumer credential. Notes serves its own Browser UI
bundle at `/notes/assets/notes.js` and reads the SDK from the registry.

Node pins one registry revision and passes its matching Browser projection into each page. External apps can import the types and request the same capability:

```ts
import type {} from '@mosaic-base/notes-example';
const notes = await shell.getSdk('app.mosaic-notes.personal');
const created = await notes.create({ title: 'My note', body: 'Private content' });
```

Set `capabilityOptions['app.mosaic-notes.personal'] = { scope: 'notes' }`. Browser and Node separately supply current user session context only for that capability. Core's registry access grants apply to code; the Notes API still verifies its own realm and user on each request.

## Behavior and data

Create drafts, edit, publish/unpublish and delete in the embedded administration. Only published records enter the public HTML/API. UI writes use service-scoped identity; requests have a15-second timeout, locked pending inputs, preserved failed input and reload. The backend validates input/size, binds SQL parameters, escapes public HTML and denies direct business requests or the wrong Gateway Plane.

Public page branding uses the selected `site.config` MF. Optional managed text uses the `notes` namespace and relative key `heading`; built-in English/Chinese is used if absent. The published list is server HTML without executable app scripts; private pages include their own Shell bootstrap and application bundle. Both remain a same-origin Zone, not a third-party sandbox. The admin entry follows the existing opaque iframe isolation and receives live theme/locale/token renewal through `admin-embed`.

The application manages its own SQLite schema through `user_version`. Version 1 added the administrative publication table. Version 2 added private notes indexed by realm, user, and note. Version 3 records the authenticated operator for each successful administrative note write in the same transaction. Startup and repeated installation preserve existing records.

Private users create/read/update/delete their own notes. Every operation constrains the verified realm and stable platform `userId`; another user's ID returns404, anonymous access returns401, and ownership or publication fields in input are rejected. Private notes never appear in the publication table, public HTML, published API or admin publication list. Only the separate administrator workflow publishes content.

On the primary site, anonymous private-page access goes through `/auth?redirect=…` and returns to the same safe path/query after login. Portal renews expired access at its writable GET/HEAD boundary; Gateway removes refresh/admin Cookies before Notes receives the request. APIs do not implicitly refresh or replay writes. Browser identity invalidation hides private content, retires the old Shell, and rechecks the platform; logout in another tab also revokes subsequent backend access. Missing records return404, application failure returns502/503, and disabling the owner service closes existing page/API/asset/admin routes without deleting data.

A mapped Notes site shows published notes until the administrator approves site identity for the Notes page mount and authorizes the private Notes API under the Notes scope. Bind the same realm as `MOSAIC_NOTES_AUTH_REALM` and approve only `GET /mine`, `POST /mine`, `GET /mine/:id`, `PUT /mine/:id`, and `DELETE /mine/:id`. The private page loads without records, then the browser restores its site session or starts sign-in through the Auth SDK with the verified local path. The server verifies the Gateway's per-request site receipt before accessing that user's notes. The same-origin check still applies to writes.

Notes preserves `?locale=en-US` or `?locale=zh-CN` on its own links after resolving the current mount. The brand resolves `mosaic://` to the primary site. Theme follows the default site's existing public `mosaic-theme` preference key (`light`, `dark`, `auto`); this is a preference protocol, not a credential store. Zone navigation starts a new document/runtime and does not share a parent React context. Keep its database directory with the application deployment. Stopping or removing a directory entry does not delete this file. Full backups/multi-node operation are outside this reference.

Run `pnpm --filter @mosaic-base/notes-example test` and the [registry acceptance](../../docs/MF_REGISTRY.md#verify-locally). The latter verifies the real Notes module in an independent Browser and Node consumer, release rollback and private file revocation against a fresh temporary Core. The feature flags remain off on default installations.
