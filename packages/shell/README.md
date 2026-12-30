# Mosaic Shell

Shell is a headless runtime library: it loads MF SDKs from a global registry snapshot, reuses instances within a scope and disposes them when the scope ends. There is no Shell page, service or port. It produces the runtime and the shared HTTP, navigation, locale and key/value storage providers; Auth, site configuration, translations and content come from separate SDKs. See the [MF capability catalog](../../docs/SDK.md#mf-capability-catalog) for the exact exports, asset hosts and consumers.

From the repository root:

```sh
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/auth-sdk build:mf
pnpm --filter @mosaic-base/shell-consumer-example build
node scripts/mf-registry-acceptance.mjs
```

Prerequisites and data boundaries for the acceptance run are in the [minimal host example](../../examples/shell-consumer/README.md). There is no public npm or image publishing commitment.

## Entry points

| Entry | Purpose |
| --- | --- |
| `@mosaic-base/shell` / `contracts` | Transport, factory, configuration, host and the extensible `SdkRegistry` types; no domain implementations |
| `@mosaic-base/shell/bootstrap` | The official browser MF adapter, `startShell` and `readPublicBootstrap`, consuming Core's public registry projection |
| `@mosaic-base/shell/node` | The native Node loading adapter; a producer's Webpack plugin does not register itself in a host without Webpack |
| `@mosaic-base/shell/react` | `ShellProvider` preloading and `useSdk`; React is provided by the host |
| MF `./runtime` | The official `platform.shell` capability; a host starts it with `startShell` |
| MF `./http` | Optional `platform.http` transport for SDK factories |
| MF `./navigation` | [`platform.navigation`](../../docs/SDK.md#unified-page-navigation) resolves global and current-mount links via `platform.http` |
| MF `./locale` | Optional `platform.locale`; request snapshot on Node, read/set/subscribe in Browser |
| MF `./storage` | Optional `platform.storage` backed by a host adapter. Both artifacts export it; the official registry offers it only in Browser. |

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

## Registry and lifecycle

`readPublicBootstrap(appId)` reads `/api/public/mf/registry` and adds the host's application ID locally. On Node, use Server SDK's `getRegistrySnapshot()` with a service identity holding `shell-config:read`, then `bindRegistryPair(snapshot, appId)`. The Node process pins that pair; pass only its Browser result to the page. The same document uses it for hydration, locale and late Auth. Legacy browser documents use that endpoint. New server-rendered Shop and Checkout documents use `readBrowserRegistry(apiBaseUrl)` and embed its result in the HTML for delayed browser startup.

The registry groups activation and rollback by producer package. Existing Node processes stay on their pinned revision; restarting the process picks up the active release. See [the registry guide](../../docs/MF_REGISTRY.md) for publishing, approved private Node transports, and protected built-ins.

## Verify

```sh
pnpm --filter @mosaic-base/shell test
```

The unit tests cover scoping, late factories, retries, cancellation and reverse-order disposal.
