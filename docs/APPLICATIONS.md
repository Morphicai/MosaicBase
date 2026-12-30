# Application integration

Mosaic Base carries independent applications through SDK/HTTP contracts and the service catalog. These references cover site rendering, independent apps and deployment.

- [Default site](../packages/default-site/README.md) — an existing site consuming platform capabilities.
- [Notes example](../examples/mosaic-notes/README.md) — an application that owns its data, its migrations and a controlled admin surface.
- [Deployed blog example](../examples/deploy-platform-blog/README.md) — an independent Coolify deployment connected to Portal navigation, using Mosaic Admin and the published articles SDK.
- [App-development skill](../.agents/skills/mosaic-app-development/SKILL.md) — how an agent creates an extension that follows the rules on this page.

Mosaic Shell is the headless composition runtime and the SDK lookup point for Shell applications. Shell builds the runtime and basic providers; the Auth and Client SDK packages build their own modules. Core publishes their releases in the [global MF registry](MF_REGISTRY.md). The [minimal host](../examples/shell-consumer/README.md), the [default site](../packages/default-site/README.md) and Notes request capabilities by ID. The standard deployment is described in [self-hosting](SELF_HOSTING.md); Notes joins it as an optional Compose overlay.

The default site (`packages/default-site`) is the bundled page renderer: fallback home, auth, profile and localized 404. It consumes Mosaic Shell, which loads SDKs and owns no pages. Portal handles page/API/Zone dispatch and writable cookie handoff. Notes demonstrates an independent business with its own data, and Shell Example demonstrates the minimal host.

## Application relationships and MF

Use `appKey` as the identity declared by the application. Core binds it to a registered service instance; for a standalone application the service key matches `appKey`, while a managed deployment may have its own service key. Associate additional page, API and admin entries through their explicit Gateway targets. The operations view uses these relationships and does not group services with the same address or grant extra access. The [global MF registry](MF_REGISTRY.md) separately holds package, capability and release records. Consumers do not create an application mapping. See the [application and capability model](APPLICATION_CAPABILITY_MODEL.md) for the distinction between routes, SDK contracts and MF exports.

## What an application owns

| Content | Ownership and how it is consumed |
| --- | --- |
| Pages, application-local navigation, business interaction | The application owns them. Do not push personalized layout into shared site configuration. |
| Public site, articles, entries | Read through the business SDK. SSR uses an absolute API URL, the public client is anonymous, requests memoize per request; entry caching is an application choice. |
| User login and identity | Separate AuthSDK/AuthUI; the server-side client is created per request. Application resources declare their own project/directory scope. |
| Business tables and migrations | The application's own database. The application owns persistence, versioning and idempotent install; it never connects to platform tables or another business database. |
| Page/API routes | The platform registers scope and target; the Gateway forwards by wildcard. Local business routes and their permissions are declared by the application. |
| Admin entry | Catalog permission decides whether entry is allowed. The 120-second delegated identity is introspected in real time through the SDK, and business read/write permissions are still checked separately. |

The authoritative interfaces are the [business SDK](../packages/client-sdk/README.md), [AuthSDK](../packages/auth-sdk/README.md), [ServerSDK](../packages/server-sdk/README.md) and the [admin embed protocol](../packages/admin-embed/README.md). Do not assemble a second authentication API, and never let menu visibility stand in for server-side authorization.

## What is runnable today

The default site carries the home fallback renderer (site configuration + dynamic entries), auth/profile, SSR/SEO, published media and localized 404, and picks up its selected MF SDKs through Shell. Independently registered zones each own their pages: one registration row per page namespace, with enable/disable stored as data. Applications never connect to the platform database. The earlier [zone businesses](../examples/zone-businesses/README.md) are a legacy composition.

The [optional Content Blog](../packages/zone-content/README.md) ships as a separate application.
Its explicit install command reuses the service catalog, the article SDK and Mosaic Admin's
existing content tools. The [Mosaic official site](https://github.com/Morphicai/mosaic-site)
owns its product pages, architecture, cases and docs as a separate project.
`mosaic-blog` remains the custom deployment
example, with its own routes and comments.

Mosaic Notes runs with its own SQLite file and transactional migrations. Its public list is server-rendered HTML with no application script and shows only records an administrator published; its private page consumes the application's own `app.mosaic-notes.personal` MF and gives real users CRUD. Private data is scoped by the verified realm/userId in every query and stored in separate tables from published records. The admin page keeps controlled CRUD/publish, inherits the host theme and language, and the backend verifies the signed Gateway context plus the limited identity. The Node 22 experimental SQLite driver belongs to this single-process reference only; it does not widen the platform's supported deployment matrix.

An application can declare a page Zone, scoped API and embedded Admin in one declaration. In [Services → Add application](../examples/mosaic-notes/README.md#discover-and-approve-the-application), enter the internal origin. Core shows the declared name, description, stable `appKey`, proposed entries and [reusable capabilities](MF_REGISTRY.md#discover-and-enable-a-business-extension). The capability list is discovered automatically. When MF extensions are enabled, Core validates release artifacts in the background after integration; the registry controls activation. Approve the entries to create their catalog records. A Gateway scope is the API prefix, for example `notes` in `/api/notes/*`; the declared target path tells Gateway where inside the application to forward the request. Public pages match their own path patterns. Portal discovers newly registered `pathPattern`s with a 60-second catalog TTL. Gateway checks current enablement on each forwarded request.

A Zone served on the primary site shares that site's origin. Use a separate mapped origin where origin isolation is required, and review the routes and identity grants before publication. Second- and third-party admin entries keep using opaque iframes; credential, window/source, CSP and renewal constraints live in the [embed protocol](../packages/admin-embed/README.md). Only per-service derived keys are distributed — never the platform master key. Internal port limits and the current install protocol boundaries are covered by [third-party onboarding](THIRD_PARTY_ONBOARDING.md).

## Service catalog writes and operations reads

Manual registration creates a new row and rejects an existing service key.

- `GET /api/system/services` returns each row's `id` and `configurationRevision`. Directory edits, enable/disable, removal and Gateway rollback compare `expectedServiceId` and `expectedRevision`. V2 declaration approval also compares `expectedSourceRevision`, `expectedDeploymentAttempt` and the discovered candidate's `integrationFingerprint` as `expectedFingerprint`. The legacy manifest approval uses `pendingFingerprint`. On 409, keep the draft and review the current record before retrying. Health and discovery observations do not advance the directory revision.
- **Services** groups entries by installation and identifies platform services, the default site and optional applications. Open **Runtime access** to inspect discovered and applied revisions, declared permissions, declared SDK requirements, actual entry and mount states, and admin render mode. Health checks, grants, published MF releases and selection are shown separately. The MF registry records selection and artifact availability. Consumer SDK loading is unobserved.
- Use **Pause pages** to close V2 page entries while preserving the current availability of API, administration, explicit static assets and health checks. **Disable integration** closes the application's Mosaic entry points while retaining its data and configuration. Restoring the integration preserves each saved page state, including legacy page rows saved as disabled. Use **Resume pages** to reopen them. Runtime processes and MF selection have separate controls.
- To release a declaration's routes and origin, disable the integration and choose **Remove application declaration**. Review the owned entries, direct directory and Gateway references, and saved domain mounts. Clear blocking references first. The Core endpoint `DELETE /api/system/application-declarations/{key}` requires `platform:service:write` and the expected service ID, directory revision and source revision. Business data, deployment history and published MF artifacts are retained. Review role assignments, site identity, MF selection and Node SDK credentials separately. A deployment or startup configuration that still declares the application can recreate a directory registration.
- **Add application** discovers a source and opens its pending details. Use **Register manually** for services without a declaration. For a declared app, **Edit** lets an authorized operator review requested grants and change a standalone source. The prior integrated configuration remains live while a source change awaits approval. Managed sources follow the deployment record.
- Use **Menu name** in the service editor to localize the Admin entrance. The field accepts direct text or a reference from **Translations**. [Translation references](TRANSLATIONS.md#text-references)
- Repeating the same application key and normalized origin opens the existing record. A discovery origin belongs to one application; manual entries cannot use an origin already claimed by a declaration. If a manually registered entry already uses that origin, discovery reports the conflict. The bundled Blog and Commerce migrations can adopt their matching first-party records in place. [Commerce approval steps](../packages/order-service/README.md#run-commerce-with-mosaic)
- `POST /api/system/service-applications/:appId/diagnose` runs the existing bounded health/manifest checks against explicitly related registered targets (concurrency 3, 15-second total budget, 3-second per stage). It returns staged results plus safe next steps. It accepts no arbitrary URL, runs no remote MF inside Core, writes no business data, and its immediate results are not written back to the probe panel.
- `GET /api/system/services/:key/impact` returns the affected declaration entries, direct directory and Gateway references, saved mounts and check time together with the `configurationRevision`/`serviceId` baseline needed to confirm. Confirming after the target changed is rejected with 409. The admin service workspace exposes this as a read-only operations dialog, and the service catalog's enable/rollback/delete confirmations show the same impact preview before submit.
- `GET /api/system/workbench/summary` returns real to-do items for a signed-in administrator: it checks `platform:content/i18n/storage/service:read` per source before querying that source's counts (drafts, missing translations, unfinished storage operations, unhealthy services). Sources the caller cannot read are omitted; each source carries `available/unavailable/checkedAt`, and a failure is never reported as zero. The admin home renders these as to-do cards that link only to existing filtered lists.

The [service workspace image acceptance](../scripts/service-workspace-image-acceptance.mjs) covers discovery, duplicate lookup,
source changes, runtime state, MF selection, and stopping/restoring access in Edge. It uses a fresh Compose project
with the local `mosaic-services-check-<service>:local` images (or the image overrides at the top of the script).

## Public site navigation

Open **Sites → Navigation menu** to edit the shared header and link order. Use `mosaic://` for the primary site's home. Select an approved page and enter a path within that application, such as `/orders`. For a page with the approved name `shop`, `mosaic://shop/orders` also creates a stable binding. The public link follows the entry when its preferred mount moves. A bare path such as `/marketing` with no binding stays relative to the current domain. External links use HTTPS.

Older items with only `zoneKey` need an explicit binding to the verified installation. Confirm the intended page against the pre-upgrade inventory, reselect it, and review its deep link. Items pending confirmation remain editable and hidden from the public menu. See the [menu migration steps](public-build/MOSAIC_APPLICATION_ENTRIES.md#迁移旧菜单) (Chinese) and the [navigation SDK](SDK.md#unified-page-navigation).

With authorized site read and write access, use `cms_get_record` for `builtin.site.navigation`, record key `_singleton`. Preserve the full objects for unchanged items, then submit the complete ordered list with `cms_update_record` and `input: { expectedRevision, items }`.

Use `SiteSDK.getMenu(language)` to read the published list and pass it as `menu` to the shared `SiteLayout`. A `null` value uses the application's existing navigation. An empty list hides the header links.

When moving an existing public entry, follow the [mount and ownership handoff procedure](public-build/MOSAIC_APPLICATION_ENTRIES.md#迁移与回滚). It covers menu rebinding, site identity reapproval, transaction return URLs and the rollback limit once another application owns the original path.

## Adding an application

### Running applications in single-image mode

The [single image](../README.md#quick-start--run-it) runs all platform services in one
container. Independent applications join the same way as in multi-container mode — through
the service catalog and Gateway — but the deployment steps differ:

1. **Register** the application via Admin → service catalog (same API as multi-container).
2. **Route** through Gateway. Approve the V2 declaration or register the manual route,
   and then publish any required domain mapping. Requests reach the approved target and base path.
3. **Deploy**: in single-image mode the application runs as an additional process inside the
   container (add an s6 service in `deploy/s6-rc.d/`) or as a sibling container on the same
   Docker network. In production, deploy as an independent container and point the catalog
   `baseUrl` at it.
4. For Notes, `MOSAIC_NOTES_BASE_URL` enables preparation of the optional `mosaic-notes` identity in
   the Compose configuration. Start the Notes process, then discover and approve its private origin.
   Portal serves `/notes` once the page is approved.

See [developer journey](DEVELOPER_JOURNEY.md) for the full path from evaluation to
application deployment.

Out-of-repo projects use the actual tarballs and distribution generator from the [developer kit](DEVELOPER_KIT.md); the install produces its own lockfile. Inside the workspace, keep using the skill's generator below — external developers never copy platform source or mount its `node_modules`.

Write a standalone spec for the user's business first, reusing relevant implementations and callers. When you need a starting point, generate a package with the repository skill, then replace its model, migrations and pages: generation is not authorization to register anything online or to modify data.

After integration, verify at least the CRUD paths that actually apply, publish isolation, permission denials, failure recovery, restart and disable — and re-check every affected consumer (SSR/client, language, media, search index).

Model tests and real-platform browser commands live in the reference READMEs; acceptance runs against a temporary standalone platform and application database. Interface unit tests, mocks, an existing page or an in-memory example are not a persistence loop. Notes documents its browser/Node MF, login round-trip, page renewal, two-user isolation and restart/disable commands in its README; out-of-repo installs and deployments follow the developer kit's business/SDK/Next flows, scoped by its delivery matrix. An iframe is not a module loader. Agent translation, full backup and deferred businesses stay on their own plans and are not part of this guide.
