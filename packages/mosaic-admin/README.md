# Mosaic Base Admin

`@mosaic-base/admin` (directory `packages/mosaic-admin`) is the management console: operator accounts and roles, the identity workspace, content, media, i18n, storage, the service catalog and embedded applications. It runs on port **8090**; **8091** is its reserved slot. Port rules live in [port allocation](../../docs/PORT_ALLOCATION.md). Shared packages are referenced by their real `@mosaic-base/*` names; the remaining SDK, CLI and protocol naming migration is listed in [technical identifiers](../../docs/NAMING.md).

## Run it locally

From the repository root:

```sh
pnpm --filter @mosaic-base/brand build
pnpm --filter @mosaic-base/permission build
pnpm --filter @mosaic-base/admin build
pnpm dev:admin
```

Then open `http://localhost:8090`.

Copy the non-sensitive values from [.env.example](.env.example) into your local configuration:

| Variable | Purpose |
| --- | --- |
| `MOSAIC_API_URL` | Server-side base URL for Core; dev default `http://localhost:8084/api` |
| `MOSAIC_ADMIN_PUBLIC_URL` | Canonical origin the browser uses; dev default `http://localhost:8090`; must be set explicitly in production |
| `MOSAIC_ADMIN_DEMO_ENABLED` | Set to `true` only to expose the visual mock-up at `/demo`; off by default |

The origin the browser actually uses has to match `MOSAIC_ADMIN_PUBLIC_URL`; behind HTTPS the session cookie is `Secure`. The old console on port 8082 is retired.

## Pages

| Route | What it does |
| --- | --- |
| `/setup` | Creates the site and the first administrator on an uninstalled instance; an installed instance refuses a second initialization |
| `/login` | Account and password sign-in; after repeated failures the server requires a computation challenge and keeps non-sensitive input |
| `/` | The current account and the workspace entries it can actually reach |
| `/personal`, `/personal#help` | Profile, self-service password change and real help; no user-management permission needed |
| `/articles` | Search, language/status filters, pagination and translation status; the editor adds version summaries, media, translations and publish/withdraw |
| `/categories`, `/media` | Category configuration, real uploads, media preview and article selection |
| `/site` | General site branding, default SEO and enabled languages; the page navigation stays fixed |
| `/i18n` | Namespaces, manual entries and multilingual editing, missing-entry filters, transactional import and export |
| `/users`, `/roles`, `/client-users` | Operator accounts, role resource grants and customer-side users |
| `/auth-providers` | Super-admin identity source onboarding, project publication and advanced administration |
| `/services` | Service catalog, runtime status, declaration approval, install failure/retry and events |
| `/storage` | Storage connections, candidate test/apply, default and per-purpose upload locations, pending operations |
| `/secrets` | Secret storage entries, permission-gated |
| `/deploy-targets`, `/deployments`, `/deploy-health` | Deployment targets, deployments and health, all gated by the deploy read permission |
| `/embed/{key}` | The dynamic application menu filtered by entry permission, plus the real sub-application host |

The UI language switches between local Chinese/English JSON dictionaries and is independent of the language of article content. The theme uses neutral semantic CSS variables with light and dark modes, and the logo reuses the [brand assets](../../docs/BRAND.md). Components come from the official shadcn new-york-v4 registry ([source](src/components/ui/SOURCE.md), [license](src/components/ui/LICENSE.md)) and live in `src/components/ui`; new pages reuse those components and the semantic variables in `globals.css`.

Use [EntityIcon](src/components/ui/entity-icon.tsx) next to an entity name and [IconPicker](src/components/ui/icon-picker.tsx) in its edit form. Clicking the current icon opens an anchored icon grid. The grid uses icon names as accessible labels, and the trigger previews the same result as the list:

```tsx
<EntityIcon name={record.name} icon={record.icon} />
<IconPicker name={draft.name} value={draft.icon} onChange={icon => setDraft({ ...draft, icon })} />
```

Store the icon key or `null` for automatic text fallback. For missing or unavailable keys, the display uses the first character of the name; callers can supply `fallbackText` to show up to two characters instead. Roles, article categories and the service directory use this same catalog.

Use the shared [workspace headings and page skeleton](src/components/workspace-presentation.tsx) for page and card title spacing. The workspace route already provides a localized first-load skeleton. Use [SkeletonRegion and SkeletonRows](src/components/ui/skeleton.tsx) for a section that fetches data during a filter change or an explicit refresh; leave current results visible during background polling. Use [EmptyState](src/components/ui/empty-state.tsx) after a successful read with no records. Provide an icon, a short title, and a next action only when it is available. Keep errors separate from empty results.

Service Management connects existing endpoints to Mosaic. It covers the service directory and routes, health checks, declaration review, change events, and MF module bindings. Deployments builds or releases an application through a configured deployment target. In MF & Applications, filter modules by Browser or Node; application bindings can reference both runtimes and are shown together.

Storage uses its own `platform:storage:read` / `platform:storage:write` permissions — media access never grants connection or credential management. A connection's location is fixed once created, so test the exact candidate before you apply it explicitly. Secrets are written only when the form is submitted; read-backs and SSR props never contain the original value. Scope and deployment constraints are in the [storage guide](../../docs/STORAGE.md).

## Development observation (harness)

The harness is enabled in development mode only. The current `HarnessScript` interface has no per-request body filtering, and `stop()` in `@harness-fe/runtime` does not remove browser collection hooks it already installed. The shared [observation boundary](src/components/development-observation-boundary.tsx) therefore disables collection on the storage, authentication, account, personal password change, recovery, login and Setup routes; when you enter from an observed page it isolates the previous runtime in a fresh document, so other pages keep their dev debugging.

When you add a workspace that submits or displays secrets, update that boundary as well and verify that soft navigation from an ordinary page leaves no old collection instance behind. Exercise sensitive forms in an isolated Playwright session, mask secret fields in screenshots, and record only safe summaries in logs and evidence artifacts. Production builds never render the harness script.

## Sessions and permissions

The browser signs in through this application's same-origin BFF. The JWT is stored only in a host-only, `HttpOnly`, `SameSite=Lax` cookie and is never returned to page JSON or local storage. Every sign-in gets its own random `sid`; Core checks the persistent session, the credential version and permissions together. Signing out revokes that `sid`, the personal page can renew within a fixed validity window or confirm sign-out from all devices, and when Core is unreachable the local cookie is cleared with an explicit message that server-side revocation is unconfirmed. External introspection caches are TTL-aware.

Password recovery returns a random temporary password valid for 60 minutes; after sign-in the user lands on `/recover` to set a different password, with a restricted session of at most 15 minutes that cannot reach business APIs, WebSocket traffic or embed delegation. The first successful password change consumes the recovery grant and revokes the old recovery identity. Endpoints, validity windows and failure semantics are in the [admin session guide](../../docs/ADMIN_LOGIN.md).

Normal sign-in needs only account and password. After three failed credential attempts for one account within 15 minutes, the UI shows an ALTCHA computation challenge with a retryable control — no image CAPTCHA. The challenge runs locally and follows the current language and theme. Rules and rate limits are in [admin login protection](../../docs/ADMIN_LOGIN.md).

The BFF exposes a per-module allowlist of delivered content, media, site, user, translation, control-plane and service-governance routes. Authentication management keeps Core's super-admin boundary; services and translations check read and write permissions separately. Write requests verify `Origin`, and the request body cannot choose a forward address or an `Authorization` header. Undelivered admin pages never enter the default navigation, and the UI never replaces Core's final permission check.

## Verification

```sh
pnpm --filter @mosaic-base/admin typecheck
pnpm --filter @mosaic-base/admin test
pnpm --filter @mosaic-base/admin build
pnpm --filter @mosaic-base/core build
MOSAIC_ACCEPTANCE_PHASE=ui MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
pnpm check:ports
pnpm check:docs
```

HTTP tests use a separate upstream fixture. The foundation-acceptance script boots a complete Core and a standalone admin build on a random port with a fresh temporary SQLite database; the `ui` phase checks real bilingual workspaces, controls and part of the 360px layout, and starts a temporary Portal to exercise content and SDK consumption. That fixture uses the real login-protection policy — there is no fixed challenge code or bypass — while the full production install path with the computation challenge is covered by `test:setup`. Experience the full 360/768/1440 layouts separately. Tests never modify existing site data.

The script drives Playwright Chromium and writes results and screenshots to a temporary local artifacts directory. `test:e2e` runs the same foundation-acceptance script and accepts the same phase environment variables; `test:setup` validates the normal production installation on its own:

```sh
pnpm --filter @mosaic-base/core build
mx-env run --no-global -- pnpm --filter @mosaic-base/admin test:setup
```

`test:setup` starts a production Core and a production admin built in a temporary directory without private env files, on temporary SQLite/local storage with random secrets and no Redis by default. It verifies normal sign-in, the real browser computation after failures, single-use challenges across a restart, both languages and both themes, then tears down processes, secrets and databases. This module's acceptance does not replace the three-image Docker/Compose deployment acceptance.

The Core fixture uses a full TypeScript emit so decorator metadata for TypeORM reference type aliases survives; do not switch it to transpile-only and then treat the missing type information as a SQLite model error. Existing API type diagnostics go to a separate test log — a runnable fixture does not mean the whole API type-checks. The Playwright helper launcher is CommonJS on purpose, to avoid mixing CommonJS test transformation with `.mjs` in this workspace.

## Feature notes

**Content publishing.** After the first direct publish, an article opens in the editor with its real ID. Failed save, publish, translation and category requests show an error, clear the busy state and keep the input; other writes are blocked while a write is in flight. Categories use the in-app official Card/Table instead of the demo table wrapper.

The editor saves the current body, slug and category before opening an authorized preview at `/{language}/preview/{id}`. The Admin signs a short-lived token for the issuing account, article, snapshot and language. Core checks the account's current content read permission on every request to `/api/public/articles/preview/{id}?token=...&language=...`. The preview page is excluded from search indexing. Saving a draft leaves the visitor-facing URL, body and translation list at their published values.

```sh
MOSAIC_ACCEPTANCE_PHASE=content MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- pnpm --filter @mosaic-base/admin test:e2e
```

That phase starts a separate Core, admin and Portal; the page consumes the real SDK and checks v1/v2, authorized preview, language isolation, failure retry, read-only behavior and 360/768px. There is no full version rollback or scheduled publishing workflow yet.

**Media.** `/media` asks explicitly for a public or private upload and defaults to private. The owner previews, copies and opens authenticated ID URLs; article and site pickers can only select public images. Upload, delete and picker failures are recoverable, and files already referenced cannot be deleted. Storage paths, access and SDK consumption are in the [media guide](../../docs/MEDIA.md).

```sh
MOSAIC_ACCEPTANCE_PHASE=media MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
```

Build Core and client-sdk first. The phase uses a temporary SQLite/local directory, checks real object bytes, permissions, anonymous article images and a full Core restart; it does not write to the experience database and does not stand in for Docker volume rebuilds or cloud storage acceptance. Audio/video generation cases need a local `ffmpeg`.

**Site settings and translations.** `/site` manages common branding, per-language copy and SEO, and enabled/default languages — see the [site configuration guide](../../docs/SITE_CONFIGURATION.md); its isolated phase is `MOSAIC_ACCEPTANCE_PHASE=site` with the same compiled/production parameters as media. `/i18n` covers manual management, import-back, permissions, timeout/retry and SSR/CSR consumption — see the [translation guide](../../docs/TRANSLATIONS.md); its phase is `MOSAIC_ACCEPTANCE_PHASE=i18n`. Both phases verify real admin writes plus independent SDK and Portal SSR/CSR. AI translation is not wired in yet.

The current authentication integration phase is `MOSAIC_ACCEPTANCE_PHASE=auth` with the same compiled/production parameters; it starts a temporary real Better Auth and Portal and covers policy/disputes, write-only credentials, setup conflicts, restarts, callback copying, real sign-in and revocation. Scope and limits are in [auth acceptance](../../docs/AUTH_ACCEPTANCE.md) (Chinese), and the run needs a built Core, shared contracts, AuthSDK and provider browser assets. Run Next build/acceptance phases serially so generated config snapshots do not restore each other, and keep different output directories from touching running services.

Independent persisted applications and their page/API/admin integration are described in the [application guide](../../docs/APPLICATIONS.md) and [Mosaic Notes](../../examples/mosaic-notes/README.md); the `app` phase uses its own platform and application SQLite databases and never writes experience data.

## Authentication management

`/auth-providers` gives super administrators source onboarding and configuration, provider checks, method import, project publication, status/session handling, and the user directory with archive recovery and dispute review. Review records keep their attribution or require manual recovery — identities are never transferred automatically. Provider fields, help and method descriptions follow the Chinese/English UI, while Core validates the directory and credential security constraints.

Customer-side applications consume a project's `realmKey` through `@mosaic-base/auth-sdk` or `@mosaic-base/auth-ui`; the public button preview uses the real public config rather than admin sample data. Native usernames accept letters, digits and underscores only. Real provider authorization, email and SMS require an actual deployment and provider configuration — local acceptance cannot substitute for them.

## Embedded applications

The directory tree is filtered by entry permission, and a direct visit to `/embed/{key}` is checked separately. The main session is never handed to a sub-application: a service-scoped short-lived identity travels through the handshake, and language and theme stay in sync. Second- and third-party applications run in an opaque sandbox, call management APIs with an explicit `Bearer`, and use relative `/admin/{scope}/` asset and API addresses. After a service is deactivated the proxy re-introspects and rejects requests.

The Gateway root path keeps its trailing slash, and the Next config skips the automatic slash redirect so that `/admin/{scope}/` cookie scoping and the sub-application's relative asset paths survive.

The integration protocol is in [admin-embed](../admin-embed/README.md) and a real backend example is [mosaic-service](../../examples/mosaic-service/README.md). Its isolated phase:

```sh
MOSAIC_ACCEPTANCE_PHASE=embed MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
```

Production mode builds a standalone Next output directory before starting the test server and writes evidence to the system temporary directory; omitting `PRODUCTION` uses the dev server. Every run checks for page errors and hydration mismatches and never reuses the experience database.

After adding UI copy, run `pnpm check:admin-ui` — interface language and content language stay separate.

## First install (Setup)

Core's production entry runs the existing TypeORM migrations before it listens, and the generated schema alone never marks an instance as installed. Only the Setup transaction records the installation state; a repeated request returns a conflict, and an installed instance cannot create another administrator.

The install and login pages can switch Chinese/English through the official Select while signed out, without depending on the CMS or the current account. Setup's confirm-password field is UI-only — the password is sent to Core as-is, and an empty optional name/email is omitted. Failures keep non-sensitive input and clear the password field.

## Personal account

`GET/PUT /api/me` reads and writes only the current subject's safe profile: updates accept `fullName`, `email` and `phoneNum` and never a user ID, role, status or credential field. `POST /api/me/password` verifies the old password, requires a new one of at least 8 characters and at most 72 UTF-8 bytes sent as-is, then revokes the old identity, clears the current cookie and requires a new sign-in. Core's versioned migration keeps existing accounts; admin identities without a `sid` must sign in again.

```sh
MOSAIC_ACCEPTANCE_PHASE=account MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- pnpm --filter @mosaic-base/admin test:e2e
```

This is an administrator's own maintenance capability and is deliberately not part of the customer-facing AuthSDK. Signing out revokes the current `sid` only, while "sign out of all devices" on the personal page revokes every existing admin identity of that account. Controlled server-side password recovery is performed with deployer privileges and grants only a time-limited password-change session.

## Operator accounts and permissions

Creating an account on `/users` takes a 5–20 character identifier and an 8–72 character initial password; name and contact fields are optional. Editing reads the existing roles first — a profile update never silently clears them, and clearing a checkbox removes that grant. Reading the user directory does not require reading the role directory, so an operator who cannot read roles can still edit profiles.

Core's `POST /register` (which requires `platform:user:write`) creates operator accounts; it is not customer registration, which goes through AuthSDK and the published login methods. A regular administrator cannot add roles to themselves or change the permissions of roles they belong to, cannot delete, deactivate or administratively reset their own password, and cannot modify a super administrator — self-service password change lives on the personal page.

A password reset asks for confirmation first, then returns a 32-character random temporary password shown once in that dialog, where it can be copied or selected. The old password and old admin identity stop working, and the holder is prompted to change it after sign-in — this is not a system-enforced single use. Core's operation log does not store the response. Deactivating and reactivating increment the credential version, so old JWTs never come back.

```sh
MOSAIC_ACCEPTANCE_PHASE=users MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- pnpm --filter @mosaic-base/admin test:e2e
```

The command works with real accounts and roles on a temporary SQLite database, signs in through a separate browser, and verifies customer-side detail, deactivation and re-sign-in through the real AuthSDK. Screenshots mask the temporary password.

## Scope and limits

Personal pages and help are real; full version rollback and an analytics dashboard are not delivered, and `/demo` is a visual mock-up only. Partner, marketing and order businesses stay deferred — they are not registered or shown by default. Current delivery is not a full release, a cloud vendor authorization or an acceptance of production deployment.
