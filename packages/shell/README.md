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
| `@mosaic-base/shell/bootstrap` | The official browser MF adapter, `startShell`, `readPublicBootstrap` and `readBrowserRegistry` |
| `@mosaic-base/shell/navigation` | Independent public link resolution using the Gateway page mount |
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

Use `readPublicBootstrap(appId, { format: 3 })` once per new browser document for the selected official generation. Format 2 keeps the legacy names. The original `readPublicBootstrap(appId)` preserves navigation major 1. Read the [navigation SDK guide](../../docs/SDK.md#unified-page-navigation) for mount context and contract selection.

For server-rendered pages with Browser MF only, read and embed the Browser snapshot with `readSelectedBrowserRegistry(apiBaseUrl)`, then bind it in the client with `bindRegistry`. A host using Node MF reads the matching pair with Server SDK's `getRegistrySnapshot(credential, { format: 3 })` and the `shell-config:read` service grant. Use `bindRegistryPair(snapshot, appId)` and pass only its Browser bootstrap to the page. That document uses the same revision for hydration, locale and delayed Auth startup.

Use `officialCapability(bootstrap, id)` for pinned native host option keys and `getOfficialSdk(shell, bootstrap, id)` to consume an official capability across naming rollback. Each projection contains only its own official IDs. The registry switches the full official producer set in one revision. Existing Node processes stay on their pinned revision; restarting the process picks up the active release. See [the registry guide](../../docs/MF_REGISTRY.md) for publishing, approved private Node transports, and protected built-ins.

## Verify

```sh
pnpm --filter @mosaic-base/shell test
```

The unit tests cover scoping, late factories, retries, cancellation and reverse-order disposal.
