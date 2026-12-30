# Application, MF package and capability model

An **application** owns a product surface or business. An **MF package** groups code that is released together. A **capability** is the named contract a consumer asks for. An **MF module** is the executable export that implements that contract on a particular runtime. Deploy the application, publish the package, and consume the capability.

## Objects and relationships

| Object | What it identifies | Mosaic Notes example |
| --- | --- | --- |
| Application | The business owner of pages, APIs, data and integrations. Its declaration has a stable `appKey`, a name and an optional description. It can publish capabilities, consume them, do both, or do neither. | `mosaic-notes` / Mosaic Notes |
| Registered service instance | The service record Core uses for a particular registered origin and owner. Its `serviceId` identifies the record; its service key is the operator-facing key. A standalone declaration uses `appKey` as the service key; a managed deployment may have its own service key. | A service record for `http://notes:8186`; `serviceId` is assigned by the installation. |
| Application entry | A page route, scoped API, or embedded Admin entry that Gateway can route after application approval. A single application can declare multiple entries. | Page `/notes/*`, public API `/api/notes/*`, Admin entry `/manage`. |
| MF package (producer) | A separately versioned release unit. In the registry, `producer` is the package key, bound to its registered service instance for business applications. An application can own several packages. | `app.mosaic-notes.sdk` |
| MF release | An immutable version of one package: capability declarations, each declared target and its artifact digest. Only one release per package is selected in the global registry at a time. | `app.mosaic-notes.sdk` at `1.0.0` |
| MF capability | The stable ID and SDK contract that consumer code asks for. Its major version describes the interface; its supported targets say where it can load. An active capability ID resolves to one package. The contract major and target set come from the selected release. | `app.mosaic-notes.personal`, contract `v1`, Browser + Node. |
| MF module (export) | The implementation selected for a capability on one target. `./personal` is an export path inside each target's container. In the SDK path, Shell calls its `createSdk(context)` factory to get the instance. | Browser `./personal` and Node `./personal` load different builds behind the same capability ID. |
| MF artifact | The actual manifest, remote entry, chunks and other accepted files for one target, identified by an artifact digest. All exports for that target are part of the reviewed bundle. | The Browser bundle and the Node bundle of Notes `1.0.0`, each with its own digest. |

Use **application** in the service directory, **MF package** and **release** for publishing operations, and **capability** in consumer docs and SDK calls. Use **module/export** when talking about the runtime implementation. A package can contain several capabilities; they share a release, so activation, disabling and rollback move them together, including both targets when present. Runtime targets are not application types. A package's `1.0.0`, a capability's `v1`, and the registry's global revision are three different values.

Mosaic also uses *capability* more broadly for platform features. One feature can include a Core API, Admin UI, and an MF SDK. For example, content editing in Admin and reading published articles through `content.articles` are parts of the content feature. A **permission or grant** authorizes an action or access to a resource. Resolving an SDK ID does not grant access to the data behind it; the API still checks the caller and resource. A private Node MF credential authorizes asset access, independently of business API authorization.

## Who produces, publishes and consumes

1. **The app developer** declares identity, entries and permission requests. The deployment descriptor `mosaic.app.yaml` is separate. The optional build tools turn `app.mosaic.mjs` into `/.well-known/mosaic-manifest` and any referenced `mf-release.json` files and bundles. An app can also serve compliant JSON and artifacts with its own tooling.
2. **Core** discovers the application and reads the MF metadata preview from its declared origin. Application approval configures routes and grants and binds the service instance to `app.<appKey>`. Core automatically validates releases from integrated sources when MF extensions are enabled. Core owns the registry; a release operator selects which package version becomes active.
3. **Package maintainers** build the code. Business packages belong to their registered service instance. Built-ins come from the trusted platform build: Shell publishes runtime/provider code, the Auth SDK builds authentication, the Client SDK builds content/site/translation code, and the Commerce Web SDK supplies the optional Browser buyer capability. Default Site is a consumer; it does not publish those platform packages. Portal serves public Browser artifacts, and the private Node asset route stays with Core.
4. **Consumers** ask Shell for a capability, for example `await shell.getSdk('app.mosaic-notes.personal')`. Shell resolves that ID against the loaded registry snapshot for the current runtime, then loads and initializes the code. Operators do not configure per-application MF mappings. A selected release can be resolved by new snapshots; it does not prove that any consumer has loaded it. Hosts with a pinned snapshot must refresh or restart for version changes.

For onboarding and actual commands, see [application integration](APPLICATIONS.md) and the [MF registry guide](MF_REGISTRY.md).

## What operators manage

**One application key, one namespace.** The application identity `mosaic-notes`
becomes `app.mosaic-notes`; the caller requests
`shell.getSdk('app.mosaic-notes.personal')`. A second application cannot claim
that namespace. The registry rejects a change that would let two active packages
provide the same capability ID, including two packages in the same namespace.

| Step | Result |
| --- | --- |
| Discover the application | Core reads its name, description, entries, grant requests and MF metadata. It makes no code available. |
| Approve application integration | Core applies the authorized routes and grants and reserves the derived namespace for this service instance. |
| Discover releases | Core automatically fetches and validates declared files when MF extensions are enabled. It checks the source, namespace, manifest structure, exports and digests. |
| Activate or disable a package version | The operator controls the whole package. Core checks for conflicts and switches both target projections in one registry revision. Previously published versions remain available for rollback or pinned consumers. |

There is no separate MF review, capability registration, or manual import
approval. Release details and capability contract majors are publisher
metadata. An application's SDK can indicate a required major, but Core does not
maintain capability versions separately. Namespace and structural validation do
not prove behavioral compatibility. Use real consumer tests before selecting a
build when compatibility matters.

Activation is still permissioned. It does not grant access to business data
or private Node artifacts. Browser code runs in the consuming page; Node code
runs in the consuming process. The platform does not execute that code during
discovery or activation.

Implementation references: [application integration](../packages/core/src/system/service-ops/manifest/application-discovery.service.ts), [release discovery](../packages/core/src/system/federation/capability-discovery.service.ts), [registry selection](../packages/core/src/system/federation/capability-registry.service.ts), [Shell loading](../packages/shell/src/manager.ts), and the [registry spec](../openspec/specs/capability-module-management/spec.md).
