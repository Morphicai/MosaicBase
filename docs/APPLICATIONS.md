# Application integration

Mosaic Base carries independent applications through SDK/HTTP contracts and the service catalog. Three shipped references show what that looks like in practice:

- [Default site](../packages/default-site/README.md) — an existing site consuming platform capabilities.
- [Notes example](../examples/mosaic-notes/README.md) — an application that owns its data, its migrations and a controlled admin surface.
- [Deployed blog example](../examples/deploy-platform-blog/README.md) — an independent Coolify deployment connected to Portal navigation, using Mosaic Admin and the published articles SDK.
- [App-development skill](../.agents/skills/mosaic-app-development/SKILL.md) — how an agent creates an extension that follows the rules on this page.

Mosaic Shell is the MF provider/compositor and the single SDK entry point; the [architecture](../openspec/changes/archive/2026-10-17-headless-capability-foundation/architecture.md) and [design](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md) records define that boundary. The standalone [minimal host](../examples/shell-consumer/README.md), the [default site](../packages/default-site/README.md) and Notes already consume the shipped per-surface configuration and MF. The standard deployment combination is described in [self-hosting](SELF_HOSTING.md); Notes joins it as an optional compose overlay.

The default site (packages/default-site) is the platform shell: home fallback renderer, auth, profile and localized 404, consuming capabilities through Mosaic Shell. Content businesses (blog, docs, demos, marketing) run as optional page-namespace applications — see the optional businesses below. Notes demonstrates an independent business with its own data, and Shell Example demonstrates the minimal host — neither replaces the default site. Portal is the server-side entry: it owns page/API/Zone access and writable-cookie handoff, serves no business pages of its own, and runs either in the same process as the default site or as a separate renderer.

## MF application mapping

An MF application mapping may set `entryServiceKeys` to associate registered page/admin service entries explicitly. At most 32 entries are allowed, including the current owner; the same URL does not make two mappings the same application. This field is operations metadata only: it grants no permission, changes no Gateway target, and appears in no browser/Node bootstrap. Omitting the field keeps existing extra associations when the mapping is edited; an explicit empty array removes them; the owner is always directly associated. Edits go through the application's `expectedRevision`, and association changes advance the same admin revision as any other edit.

## What an application owns

| Content | Ownership and how it is consumed |
| --- | --- |
| Pages, fixed navigation, business interaction | The application owns them. Do not push personalized layout into shared site configuration. |
| Public site, articles, entries | Read through the business SDK. SSR uses an absolute API URL, the public client is anonymous, requests memoize per request; entry caching is an application choice. |
| User login and identity | Separate AuthSDK/AuthUI; the server-side client is created per request. Application resources declare their own project/directory scope. |
| Business tables and migrations | The application's own database. The application owns persistence, versioning and idempotent install; it never connects to platform tables or another business database. |
| Page/API routes | The platform registers scope and target; the Gateway forwards by wildcard. Local business routes and their permissions are declared by the application. |
| Admin entry | Catalog permission decides whether entry is allowed. The 120-second delegated identity is introspected in real time through the SDK, and business read/write permissions are still checked separately. |

The authoritative interfaces are the [business SDK](../packages/client-sdk/README.md), [AuthSDK](../packages/auth-sdk/README.md), [ServerSDK](../packages/server-sdk/README.md) and the [admin embed protocol](../packages/admin-embed/README.md). Do not assemble a second authentication API, and never let menu visibility stand in for server-side authorization.

## What is runnable today

The default site carries the home fallback renderer (site configuration + dynamic entries), auth/profile, SSR/SEO, published media and localized 404, and picks up its selected MF SDKs through Shell. Blog, docs, demo and marketing pages live in the optional zone applications ([zone-businesses](../examples/zone-businesses/README.md)): one registration row per page namespace, enable/disable is a data change with no rebuild. Applications never connect to the platform database. The deferred business examples exist for development only and are not public features.

Mosaic Notes runs with its own SQLite file and transactional migrations. Its public list is server-rendered HTML with no application script and shows only records an administrator published; its private page consumes the application's own `notes.personal` MF and gives real users CRUD. Private data is scoped by the verified realm/userId in every query and stored in separate tables from published records. The admin page keeps controlled CRUD/publish, inherits the host theme and language, and the backend verifies the signed Gateway context plus the limited identity. The Node 22 experimental SQLite driver belongs to this single-process reference only; it does not widen the platform's supported deployment matrix.

A catalog row currently carries exactly one `entryType`. An application that provides both a page Zone and an embedded admin registers two entries whose targets point at the same backend — copy the setup from the [Notes registration notes](../examples/mosaic-notes/README.md#register-two-entries-for-one-application) instead of changing Core for every business API. Portal discovers newly registered `pathPattern`s with a 60-second catalog TTL; every forwarded request still goes through the Gateway, which re-checks current enablement rather than trusting a cached route.

A public Zone is same-origin with the main site. It is not a security sandbox for untrusted JavaScript. Second- and third-party admin entries keep using opaque iframes; credential, window/source, CSP and renewal constraints live in the [embed protocol](../packages/admin-embed/README.md). Only per-service derived keys are distributed — never the platform master key. Internal port limits and the current install protocol boundaries are covered by [third-party onboarding](THIRD_PARTY_ONBOARDING.md).

## Service catalog writes and operations reads

Creating a catalog entry registers a new row and refuses to overwrite an existing entry with the same name.

- `GET /api/system/services` returns each row's `id` and `configurationRevision`. Edits, enable/disable, delete and Gateway rollback must send the `expectedServiceId` and `expectedRevision` you saw. On success use the returned revision; on 409 keep your input and re-read the row — never auto-latest the revision at submit time to dodge the conflict. Approving or rejecting a declaration additionally requires the `pendingFingerprint` you saw, sent as `expectedFingerprint`. Health results, pull timestamps and install observations do not advance the configuration revision.
- `GET /api/system/service-applications/:appId/operations` is the `platform:service:read`-guarded aggregate read; the admin same-origin BFF path is `/api/service-applications/:appId/operations`. It projects entries, configuration revision, recent health/declaration/install state and both MF selections for explicitly related services. Gateway routing status only means the routing configuration resolves — it says nothing about whether an upstream request succeeded — and MF selections report `unobserved` until a real consumer reports back.
- `POST /api/system/service-applications/:appId/diagnose` runs the existing bounded health/manifest checks against explicitly related registered targets (concurrency 3, 15-second total budget, 3-second per stage). It returns staged results plus safe next steps. It accepts no arbitrary URL, runs no remote MF inside Core, writes no business data, and its immediate results are not written back to the probe panel.
- `GET /api/system/services/:key/impact` returns a static single-entry impact projection (explicitly related applications and `gatewayTargets` that reference it, plus the check time) together with the `configurationRevision`/`serviceId` baseline needed to confirm. Confirming after the target changed is rejected with 409. The admin "MF & applications" row exposes this as a read-only operations dialog, and the service catalog's enable/rollback/delete confirmations show the same impact preview before submit.
- `GET /api/system/workbench/summary` returns real to-do items for a signed-in administrator: it checks `platform:content/i18n/storage/service:read` per source before querying that source's counts (drafts, missing translations, unfinished storage operations, unhealthy services). Sources the caller cannot read are omitted; each source carries `available/unavailable/checkedAt`, and a failure is never reported as zero. The admin home renders these as to-do cards that link only to existing filtered lists.

## Adding an application

Out-of-repo projects use the actual tarballs and distribution generator from the [developer kit](DEVELOPER_KIT.md); the install produces its own lockfile. Inside the workspace, keep using the skill's generator below — external developers never copy platform source or mount its `node_modules`.

Write a standalone spec for the user's business first, reusing relevant implementations and callers. When you need a starting point, generate a package with the repository skill, then replace its model, migrations and pages: generation is not authorization to register anything online or to modify data.

After integration, verify at least the CRUD paths that actually apply, publish isolation, permission denials, failure recovery, restart and disable — and re-check every affected consumer (SSR/client, language, media, search index).

Model tests and real-platform browser commands live in the reference READMEs; acceptance runs against a temporary standalone platform and application database. Interface unit tests, mocks, an existing page or an in-memory example are not a persistence loop. Notes documents its browser/Node MF, login round-trip, page renewal, two-user isolation and restart/disable commands in its README; out-of-repo installs and deployments follow the developer kit's business/SDK/Next flows, scoped by its delivery matrix. An iframe is not a module loader. Agent translation, full backup and deferred businesses stay on their own plans and are not part of this guide.
