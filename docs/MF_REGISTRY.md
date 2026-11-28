# MF capability registry

Core registers capabilities and publishes a single versioned snapshot. Portal serves Browser files from `/mf/<digest>/`; Node files stay on Core's internal asset route. Shell is a library, and Default Site and other applications are independent consumers.

Each capability has a stable ID. An MF package (identified by its `producer` key) activates, stops and rolls back as one release across all its capabilities and declared runtime targets. Use a separate package for capabilities that need independent releases. The platform reserves its own capability namespaces and container names. See the [application and capability model](APPLICATION_CAPABILITY_MODEL.md) for the objects and [what the registry checks](APPLICATION_CAPABILITY_MODEL.md#what-operators-manage).

Browser and Node are build targets, not application categories. Browser artifacts execute in a visitor's browser and are served by Portal. Node artifacts execute in a server-side consumer, for example during SSR, and are served by Core on the private network. Publish both targets only when both are needed. `auth.client` supports both under one ID; `platform.storage` is Browser only.

Register HTTP services, page routes and management entries in the [service directory](APPLICATIONS.md#application-relationships-and-mf). An application that only consumes published capabilities does not submit an MF release. A service that offers reusable runtime code separately publishes it in the MF registry. It can do both jobs; publishing code does not add a Gateway route or grant access to a business API.

## Consume a capability

Use `readPublicBootstrap(appId)` in a Browser-only app. A Node app with its own service identity and the `shell-config:read` grant reads a matching pair and passes **only** the Browser result to its page:

```ts
import { bindRegistryPair, startShell } from '@mosaic-base/shell/bootstrap';
import type { RegistryPair } from '@mosaic-base/shell';
import { createNodeModuleLoader } from '@mosaic-base/shell/node';

const pair = bindRegistryPair(await serverSdk.getRegistrySnapshot<RegistryPair>(), appId);
const loader = createNodeModuleLoader();
const shell = await startShell({ bootstrap: pair.node, loader, host: { apiBaseUrl } });
try {
  const articles = await shell.getSdk('content.articles');
  // Use articles for this request and serialize pair.browser to the page.
} finally { await shell.dispose(); }
```

Cache the pair and loader per Node process; instantiate SDKs per request. Use the same Browser projection through initial hydration, language updates and a delayed login prompt. Do not put Node URLs or credentials into HTML. API grants, user sessions and Gateway routing are separate from reading the registry. A Node restart picks up a new revision. A Browser-only consumer fetches the new revision when a new document starts.

## Official releases

Start from an empty installation on this registry baseline. Setup creates the site account and data; Core installs the official artifacts at startup. Keep Core's SQLite and artifact storage persistent. A repeat install preserves the selected versions, including a rollback. There is no old MF table import or per-app configuration.

In the Core container, use its trusted local command (run with the same database and artifact environment as Core):

```sh
cd /app/packages/core
node dist/src/tools/mf-registry.js list
node dist/src/tools/mf-registry.js import /app/mf/official
node dist/src/tools/mf-registry.js select platform.content <version> <expected-revision>
```

Place the official build output under `shell/{browser,node}`, `auth/{browser,node}` and `content/{browser,node}` when importing a separate official build. Only use artifacts from the trusted platform build. Select a previous version using the same command to roll back; old published immutable assets remain available for pinned consumers. A stale expected revision always returns a conflict. Regular Admin controls cannot edit an official release.

## Discover and enable a business extension

Open **Services → Add application** and enter the origin that Core can reach.
The service must expose `/.well-known/mosaic-manifest` with a unique, stable
`appKey` and its versioned, same-origin release references. Core reads
`mf-release.json` to preview each capability's ID, description, declared
contract version and runtime targets. Preview does not fetch executable files
or block integration when some MF metadata is unavailable.
Use the [handwritten examples](../examples/application-declarations/README.md)
or [optional build tools](../examples/application-declarations/tooling.md).

Approve application integration to bind the service instance to
`app.<appKey>`, such as `app.mosaic-notes`. There is no extra namespace input,
MF import action or review. Core discovers and validates releases from approved
sources in the background. In the application details, under **MF releases**, select
**Activate version** for a verified package. One action affects all capabilities
and both targets of that release. Disable it to remove those capabilities from
new snapshots, or select a previous verified version to roll back.

Business packages and capability IDs must stay under their application's
namespace. Core refuses a namespace occupied by another service, a duplicate
capability ID in the active snapshot or different content under an existing
release version. The capability list is read-only and comes from the publisher;
the declared contract version is not a compatibility guarantee.

For business extensions, enable `MOSAIC_MF_EXTENSIONS=true`. Enable
`MOSAIC_MF_NODE_EXTENSIONS=true` only when the deployment allows third-party
Node execution. Import checks structure, declared exports and file digests; it
does not run the extension or test its behavior. Activation is the operator's
decision to let consumers load the code. Already loaded code can remain in memory
after disable.

For private Node consumption, an administrator with `platform:mf:grant` issues
a consumer credential with `POST /api/system/mf/identities` and
`{ serviceKey, expectedServiceId, nodeCapabilities }`. Include the complete
Node capability set of each private package the consumer may load. Pass that
credential to `getRegistrySnapshot(credential)` and
`createNodeModuleLoader({ privateAssets: { origin: apiBaseUrl, credential } })`.
The credential stays in the protected Node environment and is used for the
manifest, entry and chunk requests. Revoking it at
`POST /api/system/mf/identities/revoke` with `{ serviceId }` blocks subsequent
reads, including with an older snapshot. Already loaded code remains in memory.

## Verify locally

After building Core, Portal, Shell/Client/Auth MF, Auth UI, Server SDK, and the Notes reference, run `node scripts/mf-registry-acceptance.mjs`. It uses a new temporary SQLite database, a local Portal, an independent deployment-blog process and Chromium. It does not write to the experience database. Set `MOSAIC_NOTES_KIT` to a built [Developer Kit](DEVELOPER_KIT.md) to build and run an independent Notes workbench. For the real provider image, build `docker build --target notes -t mosaic-notes-acceptance:local .` and set `MOSAIC_NOTES_IMAGE=mosaic-notes-acceptance:local` for the same run.

To include the standalone Shell example and the optional Content Blog, build their Next packages first and set `MOSAIC_SHELL_CONSUMER_ARTIFACT` and `MOSAIC_ZONE_CONTENT_ARTIFACT` to their build directories, relative to each package (usually `.next`). The test starts both from their built output, checks live translations and verifies separable Blog and MF assets.

For a packaged install, build the canonical Dockerfile targets `core`, `portal`, `default-site` and `admin` as `mosaic-mf-registry-check-<target>:local`, then run `node scripts/mf-registry-image-acceptance.mjs`. The script owns a uniquely named Compose project and removes only that project's temporary volumes. Set `MOSAIC_MF_ACCEPTANCE_IMAGE_PREFIX` if the local tags use another prefix. The older per-application mapping fixtures are historical; use these suites when verifying this registry.
