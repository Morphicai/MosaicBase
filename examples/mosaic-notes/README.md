# Mosaic Notes: an independent application

A small application with its **own SQLite file and versioned migration**, public server-rendered notes, a published-only API, and administration embedded in Mosaic Base. It imports published SDK packages and owns its data; it never imports Core entities or opens the platform database.

This example requires Node22.13+ with the experimental `node:sqlite` API (verified locally on22.22.1). It is a single-process reference, not a multi-node database or a production capacity promise. The default platform runtime support remains documented separately.

## Start

From the repository root, install workspace dependencies, then build `@mosaic-base/client-sdk`, `@mosaic-base/server-sdk` and `@mosaic-base/permission`. Run `mx-env run --no-global -- pnpm --filter @mosaic-base/notes-example start` with these values configured through your protected environment editor:

| Key | Purpose |
| --- | --- |
| `MOSAIC_NOTES_API_URL` | Server-only platform API base, default `http://localhost:8084/api` |
| `MOSAIC_NOTES_IDENTITY_SECRET` | This application's dedicated derived service secret; required, never the platform master |
| `MOSAIC_NOTES_SERVICE_KEY` | Directory service key, default `mosaic-notes` |
| `MOSAIC_NOTES_SCOPE` | Public page/API scope, default `notes` |
| `MOSAIC_NOTES_DATABASE_PATH` | This application's durable SQLite file, default `./data/notes.sqlite` relative to application cwd |
| `PORT` | Internal listening port, default8182 |

Keys/scopes accept lowercase slugs up to44 characters so an `-admin` entry fits the platform50-character bound. See [key distribution](../../docs/THIRD_PARTY_ONBOARDING.md#三密钥怎么给). Keep the internal port private; the example listens on loopback. Health, manifest and idempotent schema-install endpoints are infrastructure endpoints, not public business APIs. The current install protocol has no remote installer identity; do not expose these endpoints by publishing the raw port.

## Register two entries for one application

The current registry has one entry type per row. Register the public Zone and its separate administration entry, both targeting the same service. No Core business route edits are needed.

```json
{
  "key":"mosaic-notes","name":"Mosaic Notes","baseUrl":"http://127.0.0.1:8182",
  "scope":"notes","entryType":"zone","pathPrefix":"/notes","enabled":true,
  "healthPath":"/health","trustLevel":"third-party","grants":["auth:introspect"],
  "gatewayTargets":{
    "page":{"serviceKey":"mosaic-notes","basePath":""},
    "publicApi":{"serviceKey":"mosaic-notes","basePath":"/public"},
    "internal":{"serviceKey":"mosaic-notes","basePath":""}
  }
}
```

```json
{
  "key":"mosaic-notes-admin","name":"Notes administration","baseUrl":"http://127.0.0.1:8182/manage",
  "scope":"notes-admin","entryType":"embed","embedUrl":"http://127.0.0.1:8182/manage/",
  "menuTitle":"Notes","permCode":"mosaic-notes:notes:read","enabled":true,
  "healthPath":"/health","trustLevel":"third-party","grants":[],
  "gatewayTargets":{"admin":{"serviceKey":"mosaic-notes","basePath":"/manage"}}
}
```

Use the actual protected service management API or `/services` editor. These addresses describe the example's local runtime, not public browser URLs. Review the actual root and `/manage` manifests in Administration; grant the service only `auth:introspect` and operators only the required `mosaic-notes:notes:read/write` permissions. The application verifies signed Gateway Plane/audience plus the actual delegated identity on every management API call. Read permission does not grant write permission.

The public URL is Portal's `/notes`; public data is `/api/notes/notes`. The administration URL is `/embed/mosaic-notes-admin`. The Portal discovers Zone entries with its current60-second TTL; restarting Portal or waiting for the next directory refresh makes a newly registered prefix visible. Once forwarded, each Gateway request checks current enablement, so a cached page route cannot bypass application disablement.

## Behavior and data

Create drafts, edit, publish/unpublish and delete in the embedded administration. Only published records enter the public HTML/API. UI writes use service-scoped identity; requests have a15-second timeout, locked pending inputs, preserved failed input and reload. The backend validates input/size, binds SQL parameters, escapes public HTML and denies direct business requests or the wrong Gateway Plane.

Public page branding uses SiteSDK. Optional managed text uses the `notes` namespace and relative key `heading`; built-in English/Chinese is used if absent. The C page is server HTML without executable app scripts; it remains a same-origin Zone, not a third-party sandbox. The admin entry follows the existing opaque iframe isolation and receives live theme/locale/token renewal through `admin-embed`.

The application owns migration version1 via SQLite `user_version`; startup and repeated installation preserve existing records. Keep its database directory with the application deployment. Stopping or removing a directory entry does not delete this file. Full backups/multi-node operation are outside this reference.

Run `pnpm --filter @mosaic-base/notes-example test`. The isolated platform/browser integration is `MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PHASE=app MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs`; build Core before this command. It creates its own platform and application databases, ports and secrets, and never writes an existing site.
