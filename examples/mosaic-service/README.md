# Mosaic microservice integration example

A standalone Node backend plus admin page. The data belongs to the example process and reads no platform database. It exposes health, real process metrics, manifest, its own idempotent install and protected record CRUD. The admin page uses the admin-embed SDK, and the backend uses server-sdk to verify platform identity.

## Run

Build `@mosaic-base/server-sdk` first, then provide these through a protected environment:

| Variable | Meaning |
| --- | --- |
| `MOSAIC_EXAMPLE_SERVICE_KEY` | Service key in the catalog; default `audit-demo` |
| `MOSAIC_EXAMPLE_API_URL` | Absolute platform API base |
| `MOSAIC_EXAMPLE_IDENTITY_SECRET` | This service's dedicated derived identity secret — never the platform master key |
| `PORT` | Listen port; a random free port when omitted |

Start it with `mx-env run --profile <profile> -- node examples/mosaic-service/server.mjs`. Register the service in the catalog as a standalone service, grant `auth:introspect`, and set the `admin`/`internal` targets for its scope. Entry permission comes from the service's own manifest (`records:read`); writing records requires `records:write`. Installation is triggered by the platform's fixed path and cannot be used to change platform authorization.

`MOSAIC_EXAMPLE_FAIL_INSTALL=true` exists only to exercise acceptance of a failed install and retry; a normal demo installs successfully by default. Example records live in memory and disappear when the process stops — this is not a production storage option.

The embedded admin page derives the Gateway root from `document.baseURI`, and uses the SDK handshake and refresh to obtain a short-lived delegated identity; its API never depends on the parent page's cookie. Host language/theme changes are announced immediately, and the backend introspects in real time, checking `records:read` and `records:write` separately. Protocol details are in [admin-embed](../../packages/admin-embed/README.md).

When identity refresh fails, the example shows a retry prompt instead of leaving an unhandled promise rejection. This example exists to verify the admin sub-application protocol: the integrating application owns its own data persistence, customer-facing frontend and independent business migrations — in-memory CRUD is not a database design.
