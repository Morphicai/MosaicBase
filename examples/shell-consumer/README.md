# Minimal Mosaic Shell application

A standalone Next application that reads the same Core translation through the Node and Browser MF runtimes. It has its own pages and styling. The public example requests HTTP and translations only; an optional `/auth` page consumes the official Auth capability.

## Build and run

Build the [official MF artifacts and Core](../../packages/default-site/README.md#build), then start and initialize Core. Register a service named `shell-example` with `shell-config:read` and give it its own service identity. In the translation workspace create namespace `portal` with key `greeting` and English and Chinese translations.

```sh
pnpm --filter @mosaic-base/shell-consumer-example build
pnpm --filter @mosaic-base/shell-consumer-example start
```

Configure these server values before starting the application:

| Variable | Value |
| --- | --- |
| `MOSAIC_SHELL_API_URL` | Absolute Core API base, e.g. `http://127.0.0.1:8084/api` |
| `MOSAIC_SHELL_SERVICE_KEY` | Registered service key |
| `MOSAIC_SHELL_SERVICE_IDENTITY_SECRET` | Dedicated derived service secret |
| `MOSAIC_SHELL_APP_ID` | Runtime host label; defaults to `shell-example` |
| `MOSAIC_SHELL_NAMESPACE` | Translation namespace; defaults to `portal` |

Visit `http://127.0.0.1:8182/` or `/?locale=zh-CN`. The browser starts with the same registry revision as SSR and requests only the public Browser artifacts. When running directly on its own port, this example forwards just the public directory and Browser files to Core; no artifacts are copied. Ordinary applications served through Portal use its existing public endpoints.

The browser language buttons fetch a new translation without another document load. Retry restarts the browser Shell against the pinned revision. Restart the Next process after activating a release to use the new revision for subsequent documents. See the [registry guide](../../docs/MF_REGISTRY.md) for release operations.

## Optional Auth example

Enable a username/password source in the `default-client` realm and register your own test user. Open `/auth` to test the Node and Browser Auth integration. The Auth proxy forwards new session cookies and verifies write origins; the public translation page does not read the visitor session.

## Verify

Run `pnpm --filter @mosaic-base/shell-consumer-example typecheck`. The [registry acceptance](../../docs/MF_REGISTRY.md#verify-locally) checks the minimal host against a fresh Core as well as the platform's separate Portal and Auth flows.
