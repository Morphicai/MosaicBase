# Mosaic Shell

Shell is a standalone headless host: it loads MF SDKs according to the application mapping, reuses the instances of the current scope and disposes them when the scope ends. Base `http`/`storage` are optional; domain capabilities come from separate MFs. The Mosaic Site front end and the Notes example already consume capabilities through the browser/Node MFs — the admin console maintains the modules and application mappings, and Portal provides the server-side entry. The boundaries for delivering artifacts outside the repository and for real public deployments are in [application integration](../../docs/APPLICATIONS.md).

From the repository root:

```sh
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/auth-sdk build:mf
pnpm --filter @mosaic-base/shell-consumer-example build
node examples/shell-consumer/scripts/acceptance.mjs
```

Prerequisites and data boundaries for the acceptance run are in the [minimal host example](../../examples/shell-consumer/README.md). There is no public npm or image publishing commitment.

## Entry points

| Entry | Purpose |
| --- | --- |
| `@mosaic-base/shell` / `contracts` | Transport, factory, configuration, host and the extensible `SdkRegistry` types; no domain implementations |
| `@mosaic-base/shell/bootstrap` | The official browser MF adapter, `startShell` and `readPublicBootstrap`, consuming Core's current application projection |
| `@mosaic-base/shell/node` | The native Node loading adapter; a producer's Webpack plugin does not register itself in a host without Webpack |
| `@mosaic-base/shell/react` | `ShellProvider` preloading and `useSdk`; React is provided by the host |
| MF `./runtime` / `./http` / `./storage` | Per-target factories, built into `dist/mf/browser` and `dist/mf/node` |

An MF registration key does not have to equal the producer name: the adapter reads the real producer name from the manifest and hands it to the official Runtime. Node producers build with the async-node/Node plugin; their production output contains minified code and async chunks and must never be copied into a browser `public` directory. References: [MF Runtime](https://module-federation.io/guide/runtime/runtime-api) and the [Node plugin](https://module-federation.io/plugin/plugins/).

## Consuming and scoping

```ts
import { createModuleLoader, startShell } from '@mosaic-base/shell/bootstrap';
const loader = createModuleLoader({ target: 'browser' });
const shell = await startShell({ bootstrap, loader, host: { apiBaseUrl: '/api' } });
// After the application declares its domain contracts:
const messages = await shell.getSdk('i18n.messages');
await messages.load('portal', 'en-US');
await shell.dispose();
```

Domain type extensions live in the [host contracts](../../examples/shell-consumer/src/contracts.ts). On Node the same host reuses the loader, creates a Shell/SDK per request and uses an absolute API base URL. Public requests carry no user credentials by default; private headers and credentials are injected by the host per capability.

`getSdk` reuses in-flight creations and instances of the current scope, and an explicit retry is allowed after a failure. Loading and factory calls have timeouts and cancellation scopes; remote JavaScript cannot be interrupted reliably, so a late result never enters a disposed instance. A first remote failure can clear the corresponding failure cache, successful code is never hot-swapped, and a changed producer address requires a refresh or restart.

`storage` takes an adapter explicitly and isolates public preferences per application/capability; `forUser()` partitions them further by realm/userId. Falsy values (`false`, `0`, `''`) and TTLs are preserved, and failures throw. On identity change `dispose({ forgetUser: true })` clears the previous user's cache; an ordinary `dispose` keeps it for the same user. The default implementation stores no session, and a partition never grants backend access.

The React provider only handles preloading, errors and retries — it does not own Shell teardown; the host disposes instances and abandons stale business requests. Place the provider around interactive regions so independent SSR bodies survive. Identity notifications, context rebuilding and two-tab wiring for the Auth domain are in [AuthSDK](../auth-sdk/README.md); Shell does not embed an Auth protocol.

## Admin configuration and how it takes effect

The **MF & applications** area of a service workspace maintains each entry's key/name/target/manifest/expose/enabled state and per-target capability mappings, reusing the service read/write permissions; deleting a module that is still referenced returns 409. The public `/api/public/shell/:appId/bootstrap` returns only the browser fields that are needed, while `/api/internal/shell/:appId/bootstrap` requires the current service identity, an explicit `shell-config:read` grant and a matching application owner, and additionally returns that host's node/browser selection. Private secrets never enter a module form or a public projection.

The management API is `/api/system/federation`; the admin BFF calls it as `/api/federation`. Module and application reads include `rowRevision`: a module `POST` submits business fields only, while module `PUT` and module/application `DELETE` must carry the `expectedRevision` captured at edit time — application `PUT` requires it too, explicitly `0` when it does not exist. Application business fields are `name`/`enabled`/`ownerServiceKey`/`browser`/`node`, and the per-target selection is `{ shell, bindings }`. After a deletion the last control revision of that key is kept, so re-registering the key does not revive an old page's baseline. Control revisions are not stored in the application's business mapping and never appear in a public or server-side bootstrap.

A stale baseline returns 409 and keeps the admin's input, which can be compared and explicitly resolved in favor of the server value — nothing auto-fills the latest revision or retries over it. Deleting an application removes its mappings, after which unreferenced modules can be deleted; deletion also compares the current revision. Deployment compositions only initialize missing applications and modules, so restarts preserve the selections administrators saved. Revisions are concurrency control, not an MF semantic version or a compatibility certification.

Node reads the configuration once at startup, SSR creates an SDK per request, and first-paint hydration uses the same batch of browser selections. Explicitly restarting a browser application reads the latest configuration; a changed producer entry address still needs a full refresh or a Node restart — no hot swap. Saving, loading at runtime and service health are separate signals: disabling a module cannot retract JavaScript that is already loaded and never replaces backend authorization. Usage steps are in the [example](../../examples/shell-consumer/README.md).

## Verify

```sh
pnpm --filter @mosaic-base/shell test
```

The unit tests cover scoping, late factories, retries, cancellation and reverse-order disposal.
