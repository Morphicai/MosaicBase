# MF capability registry

Core registers capabilities and publishes a single versioned snapshot. Portal serves Browser files from `/mf/<digest>/`; Node files stay on Core's internal asset route. Shell is a library, and Default Site and other applications are independent consumers.

Each capability has a stable ID. An MF package (identified by its `producer` key) activates, stops and rolls back as one release across all its capabilities and declared runtime targets. Use a separate package for capabilities that need independent releases. The platform reserves its own capability namespaces and container names. See the [application and capability model](APPLICATION_CAPABILITY_MODEL.md) for the objects and [what the registry checks](APPLICATION_CAPABILITY_MODEL.md#what-operators-manage).

Browser and Node are build targets, not application categories. Browser artifacts execute in a visitor's browser and are served by Portal. Node artifacts execute in a server-side consumer, for example during SSR, and are served by Core on the private network. Publish both targets only when both are needed. `auth.client` supports both under one ID; `platform.storage` is Browser only.

Register HTTP services, page routes and management entries in the [service directory](APPLICATIONS.md#application-relationships-and-mf). An application that only consumes published capabilities does not submit an MF release. A service that offers reusable runtime code separately publishes it in the MF registry. It can do both jobs; publishing code does not add a Gateway route or grant access to a business API.

## Consume a capability

Choose the Browser projection when the document starts, then keep that projection for its lifetime.

| Host | Bootstrap |
| --- | --- |
| New browser-only document | Call `readPublicBootstrap(appId, { format: 2 })` at startup and reuse its result. |
| Server-rendered document with Browser MF only | Call `readBrowserRegistry(apiBaseUrl)` on the server. Serialize the Browser snapshot with the document and call `bindRegistry(snapshot, appId, "browser")` in the client. |
| Server-rendered document with Node and Browser MF | Use `bindRegistryPair` with the server SDK and serialize only the Browser bootstrap. |
| Existing navigation major 1 client | `readPublicBootstrap(appId)` preserves the legacy navigation contract. |

Projection format 2 exposes the selected capability versions. Check
`platform.navigation.contractMajor` in the projection before using the
[major 2 navigation SDK](SDK.md#unified-page-navigation). The Shell startup contract is still major 1.

A Node app reads the matching pair using its service identity with the `shell-config:read` grant.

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

## Existing Next.js host and the optional Blog

Use Shell to load `content.articles` and `content.entries` when the existing application renders
its own pages. The content implementation comes from the registry; the Next.js application does
not need to install `@mosaic-base/client-sdk`. For SSR, obtain the paired registry snapshot through
an authorized server bootstrap and keep Core's Node asset origin reachable on the private network.

Use [Next.js external rewrites](https://nextjs.org/docs/app/api-reference/config/next-config-js/rewrites#rewriting-to-an-external-url)
when Mosaic owns the whole `/blog` page. On the existing public origin, forward the following
paths to Mosaic Portal as needed:

| Paths | Purpose |
| --- | --- |
| `/blog`, `/blog/:path*` | Blog list and detail. Use ordinary links between zones. |
| `/content-static/:path*` | The Blog's own Next.js CSS and JavaScript. |
| `/api/proxy/file/:path*` | Published images and other public media embedded in content. |
| `/mf/:path*`, `/api/public/mf/registry` | Public Browser MF assets and registry discovery. |
| `/api/public/articles/:path*`, `/api/public/content/metadata/groups/:path*` | Public article and metadata reads from the Browser MF. |
| `/api/public/site`, `/api/public/locale` | Site configuration and display language. |

Set `MOSAIC_PORTAL_PUBLIC_URL` to the origin visitors actually use for the forwarded pages. The
language preference write validates that origin and saves a cookie on it. Keep the existing host's
routes and authentication, and leave Mosaic's internal registry, Node assets, management endpoints
and private media off the public rewrite list.

Local acceptance on `9a2f69f0` used an independent production Next.js build with Shell as its only
direct Mosaic dependency. Node SSR and Edge both read published bilingual articles and metadata,
including draft isolation and reads after Compose recreation. The same host served the forwarded
blog list, article detail, CSS, JavaScript and public media. Its blog language preference switched
without a document reload and survived a refresh. The host's own API remained in place.

The test selected and rolled back a compatible `platform.content` release from registry revision
3 to 4 to 5. Only the release's build metadata changed. After each Node restart both runtimes
selected the same release, with no change to the Next.js build or dependency lockfile. This test
used a local bootstrap to supply the server's registry pair and did not exercise Morphix's domain,
production network or existing sessions.

## Official releases

These commands use the deployed producer names. The [planned MF migration](public-build/MOSAIC_APPLICATION_ENTRIES.md#官方-sdk-迁移表) (Chinese) includes the Shell bootstrap ID and requires matching consumers and registry projections. Renaming an individual release will not migrate a host.

Start from an empty installation on this registry baseline. Setup creates the site account and data; Core installs the official artifacts at startup. Keep Core's SQLite and artifact storage persistent. A repeat install preserves the selected versions, including a rollback. There is no old MF table import or per-app configuration.

In the Core container, use its trusted local command (run with the same database and artifact environment as Core):

```sh
cd /app/packages/core
node dist/src/tools/mf-registry.js list
node dist/src/tools/mf-registry.js import /app/mf/official
node dist/src/tools/mf-registry.js select platform.content <version> <expected-revision>
```

Place the official build output under `shell/{browser,node}`, `auth/{browser,node}`, `content/{browser,node}` and, if included, `commerce/browser` when importing a separate official build. Only use artifacts from the trusted platform build. Select a previous version using the same command to roll back; old published immutable assets remain available for pinned consumers. A stale expected revision always returns a conflict. Regular Admin controls cannot edit an official release.

### Navigation major 2

Build the candidate with `MOSAIC_NAVIGATION_CONTRACT_MAJOR=2`. Core imports the Browser and Node contract markers together. On an existing installation, use `list`, `import` and `select platform.shell <version> <expected-revision>` to activate the verified candidate. Restart the SSR consumers so their new documents carry the selected revision.

Shop and Checkout embed the Browser projection when the server renders the document. The unversioned `/api/public/mf/registry` preserves the legacy navigation contract. The `format=2` projection exposes the selected contract, including major 1 after a rollback. A failed Shop or Checkout bootstrap prompts the user to refresh before opening a buyer session.

Record the previous Shell release, registry revision, and current `builtin.site.navigation/_singleton` revision and contents before the cutover. For an independent navigation rollback, select the previous Shell and restart the SSR consumers with transitional Core still running. If the target Core predates support for stable bindings of unnamed entries, restore the compatible menu and Core together in a maintenance window. Compare the live menu revision with the recorded migration revision and reconcile later edits before restoring. Use the deployment's datastore recovery procedure for the menu record. The current menu editor cannot reintroduce a legacy key-only binding. Retain the previous hashed storefront assets through the rollout window so a document can still load entry JavaScript after an image replacement.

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
