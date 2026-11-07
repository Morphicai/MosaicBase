# Mosaic Portal

Portal is the server-side web entry for the public site. It contains no site pages, React providers, default business SDK instances or database models. The reference application lives in [mosaic-site](../mosaic-site/README.md) and the headless host in [Shell](../shell/README.md). The package is `@mosaic-base/portal`; the source directory `optimus-next` stays as-is for now under the current repository layout (see [technical identifiers](../../docs/NAMING.md)).

Portal hands `/api/*` and registered Zones to the Core Gateway, preserving binary requests, compressed/streaming responses, status codes, response headers and multiple `Set-Cookie` headers. Zones come from the current service catalog — routes are not written per business feature. Auth renewal happens at the writable response boundary: the refreshed cookie goes both to the current page render and to the browser, while actual verification and issuance stay in Core.

Zone `GET`/`HEAD` pages go through the same renewal hand-off before the Gateway strips the refresh cookie and forwards; business backends such as Notes only validate the current access session. API and write requests never renew implicitly and are never replayed, so writes after sign-out or revocation are rejected by the backend.

## Page composition

The default entry hosts the built artifacts of the standalone reference site through Next's official custom server API. Pages, SSR, language URLs, SEO and navigation belong to the site package — Portal only calls the renderer. Set `MOSAIC_SITE_URL` to forward to a separate site process instead, or supply your own page handler in `createPortal({ render })`. Portal's core `server.ts` does not import the reference site or Next.

The default composition reuses one process and port 8086 and needs no extra site container. A standalone site listening on 8184 should be reached through Portal so API calls stay same-origin. The Next standalone output cannot be used for this custom-server composition; production packaging copies the Portal and site builds according to their real dependency closure.

## Build and run

For source development, build the MF artifacts, register the mappings and configure the identity first, following the [reference site instructions](../mosaic-site/README.md). The standard Compose setup creates the default configuration through the Core deployment entry and delivers the service's own identity through a separate read-only volume — no platform master secret is handed to Portal.

```sh
pnpm --filter @mosaic-base/portal build
pnpm --filter @mosaic-base/portal start
```

| Variable | Content |
| --- | --- |
| `MOSAIC_API_URL` | Absolute Core API base, e.g. `http://127.0.0.1:8084/api` |
| `MOSAIC_APP_ID` | Application mapping ID, default `mosaic-site` |
| `MOSAIC_SERVICE_KEY` | The owner service of that application; must hold an explicit `shell-config:read` grant |
| `MOSAIC_SERVICE_IDENTITY_SECRET` / `MOSAIC_SERVICE_IDENTITY_SECRET_FILE` | The service's own derived secret or a dedicated read-only file; Compose uses the latter automatically, Zeabur provides the former through a protected environment |
| `OPTIMUS_INTERNAL_CALL_SECRET` | Existing credential reserved for the internal Zone directory requests only; must match Core |
| `MOSAIC_SITE_URL` | Optional origin of an external page renderer; without it the composition bundles the reference site |
| `PORT` / `MOSAIC_LISTEN_HOST` | Defaults 8086 / `0.0.0.0` |

Never use a platform master secret as a service identity. `/api/health` only reports that Portal is alive — site and Core functionality are verified separately. Configuration is read during real use after installation; a pre-install health check does not need domain SDKs. After its first successful load, Node keeps the process configuration, so a mapping change in the admin console takes effect when you restart the corresponding host.

## Verify

```sh
pnpm --filter @mosaic-base/portal test
node packages/mosaic-site/scripts/acceptance.mjs
```

The second command runs against a separate temporary Core with its own SQLite database, users and files; build the reference site prerequisites first. It never touches the experience database.
