# Mosaic Portal

Portal is the server-side web entry for the public site. It contains no site pages, React providers, default business SDK instances or database models. The default application lives in the [default site](../default-site/README.md) and the headless host in [Shell](../shell/README.md). The package is `@mosaic-base/portal`, its catalog key is `mosaic-portal`, and its Compose service is `portal` (see [technical identifiers](../../docs/NAMING.md)).

Portal hands public APIs and registered Zones to the Core Gateway, preserving binary requests, streaming responses, status codes and multiple `Set-Cookie` headers. Zones come from the service catalog. It uses its own `mosaic-portal` identity to read official Node `auth.client` for session renewal. Portal serves public Browser manifests and chunks from Core at `/mf/<digest>/`; the directory and files for private Node code are not reachable through Portal. See the [MF registry](../../docs/MF_REGISTRY.md).

Zone `GET`/`HEAD` pages go through the same renewal hand-off before the Gateway strips the refresh cookie and forwards; business backends such as Notes only validate the current access session. API and write requests never renew implicitly and are never replayed, so writes after sign-out or revocation are rejected by the backend.

## Page composition

Production Portal is a reverse proxy. The standard deployment sets
`MOSAIC_SITE_URL=http://default-site:8184` to forward pages and Next assets to
the standalone renderer. API and registered Zone traffic retain their existing route to Core.
The renderer port stays private; use Portal so browser API calls and cookies stay same-origin.
Without an upstream, production Portal serves its platform ingress and returns 404 for unclaimed
pages. Source development can still load a local renderer in-process when started with `--dev`
and no upstream.

## Build and run

For source development, build the MF artifacts and configure the dedicated Portal service identity, following the [default site instructions](../default-site/README.md). The standard Compose setup creates the default configuration through the Core deployment entry and delivers the service's own identity through a separate read-only volume — no platform master secret is handed to Portal.

```sh
pnpm --filter @mosaic-base/portal build
pnpm --filter @mosaic-base/portal start
```

| Variable | Content |
| --- | --- |
| `MOSAIC_API_URL` | Absolute Core API base, e.g. `http://127.0.0.1:8084/api` |
| `MOSAIC_APP_ID` | Runtime host label, default `mosaic-portal` |
| `MOSAIC_SERVICE_KEY` | Portal's own registered service key, `mosaic-portal`; must hold an explicit `shell-config:read` grant |
| `MOSAIC_SERVICE_IDENTITY_SECRET` / `MOSAIC_SERVICE_IDENTITY_SECRET_FILE` | The service's own derived secret or a dedicated read-only file; Compose uses the latter automatically, Zeabur provides the former through a protected environment |
| `MOSAIC_INTERNAL_CALL_SECRET` | Existing credential reserved for the internal Zone directory requests only; must match Core |
| `MOSAIC_SITE_URL` | Private page renderer origin; the standard stack sets it to `http://default-site:8184` |
| `MOSAIC_PORTAL_PUBLIC_URL` | Optional public origin. For a local HTTP origin, page visits to the other loopback spelling (`localhost` or `127.0.0.1`) on the same port redirect to this URL. API requests, writes and browser asset loads are not redirected. |
| `PORT` / `MOSAIC_LISTEN_HOST` | Defaults 8086 / `0.0.0.0` |

For local interactive testing, use the same public origin in the Portal, Auth settings and application write policies. Browser sessions are specific to the host; after a redirect from the other loopback host, sign in on the configured origin.

Never use a platform master secret as a service identity. `/api/health` only reports that Portal is alive — site and Core functionality are verified separately. Portal resolves the official Node Auth from the registry when it first needs session renewal, then keeps that revision until restart.

## Verify

```sh
pnpm --filter @mosaic-base/portal test
node scripts/mf-registry-acceptance.mjs
```

The second command runs against a separate temporary Core with its own SQLite database, users and files; build the default site prerequisites first. It never touches the experience database.
