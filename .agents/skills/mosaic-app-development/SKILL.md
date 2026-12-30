---
name: mosaic-app-development
description: Create or extend an independent business application in Mosaic Base — integrate platform SDKs, Gateway page/API entries, the controlled admin surface and your own data migrations, then verify real functionality. Copy, brand or single-page style changes do not need this workflow.
---

# Mosaic app development

Build applications that run independently inside this repository. Read the user's business requirements and the relevant callers first, locate the platform capability you need, and split any new behavior into an acceptable change through the repository's OpenSpec process. Never treat the example Notes model as the default requirement for a user's product.

## Reuse what already exists

- [Application integration](../../../docs/APPLICATIONS.md): the currently supported boundaries and verification entry points.
- [Default site](../../../packages/default-site/README.md) and [Portal](../../../packages/portal/README.md): MF consumption, SSR, request isolation and Zone renewal handoff.
- [Persistent default application](../../../examples/mosaic-notes/README.md): independent data, one application declaration, private user CRUD, its own MF and public publishing.
- [Gateway contract](../../../docs/GATEWAY_SCOPE_ROUTING.md), [server SDK](../../../packages/server-sdk/README.md), [admin embed SDK](../../../packages/admin-embed/README.md): implement against the current contracts; do not copy a second identity or permission protocol.

## Create a starting point

For work outside the repository, read the [developer kit guide](../../../docs/DEVELOPER_KIT.md) and use the kit's `create-app.mjs`. After building and packing your own `sdk/`, `create-consumer.mjs` generates a second standalone Next consumer. External installs must keep the root-level local tarball overrides and generate their own lockfile — never borrow platform source or `node_modules`. The kit records build provenance, but the final image and real MF business behavior still need their own acceptance.

For platforms that support application declaration v2, use the
[application protocol](../../../examples/application-declarations/README.md) and
[build example](../../../examples/application-declarations/tooling.md).
Declare requested grants in the HTTP application declaration. The administrator
reviews integration and publisher discovery separately; generating declarations
does not register or activate anything.

For a runnable starting point inside the repository, run from the repository root:

```sh
node .agents/skills/mosaic-app-development/scripts/create-app.mjs --key mosaic-journal --scope journal --out packages/mosaic-journal
```

The generator only creates a new workspace package with app.mosaic.mjs. It registers no service, writes no environment secret, and copies no database or dependency directory. Install and build from its output, then replace the application's own model, migrations and pages. The Node 22 SQLite reference is just a verifiable starting point; if the user's framework/database differs, keep the same HTTP and authorization boundaries. The admin UI reuses the application's own official shadcn components — do not create a shared UI package.

The generated package contains a Shell launcher, a browser application and its own SDK MF build. Register one private origin and approve its application declaration. Discover, review and activate any SDK releases in the global registry. Domain SDKs are obtained through Shell at runtime — never add a static default instance again. Keep private user notes and administrator-published records in separate tables; the backend verifies realm/userId from the selected Auth MF and scopes every SQL statement to that ownership. A `userId` coming from a query or body is never authorization.

## Integration boundaries you cannot skip

- An application touches only its own tables and migrations and consumes platform capabilities over SDK/HTTP. Do not copy platform entities, share the platform database, or add business routes to Core one by one.
- The platform distributes only this service's derived key. Configure it in a protected environment editor and inject it into the process with `mx-env run` or equivalent protected injection. Never print the value to an agent, write it into code or docs, or send it to a browser. A generated application declaration is not authorization to write to a live system.
- New code uses Mosaic names; owned packages use `@mosaic-base/*`. Mosaic exports and runtime protocols stay on their current real interfaces and migrate under the [technical naming boundaries](../../../docs/NAMING.md) — add no compatibility aliases under old names.
- Public SSR clients carry no user cookies and memoize per request; an identified ServerAuthSDK is created per request. Application resources declare their own project/directory policy, and a cross-project 403 never loosens a guard.
- Verify the real Gateway signature, plane and audience; business writes still check the limited identity and business permissions. Entry visibility is not write permission, and the primary admin token is never handed to a sub-application. Admin pages follow the existing source/origin, opaque sandbox and renewal protocols.
- Describe the page, API and embedded administration in one application declaration. Core creates the corresponding Gateway entries when the operator approves the candidate. Portal's directory discovery has a TTL, while the actual Gateway re-checks enablement on every request. An iframe is not a module loader, and a public same-origin Zone has no opaque isolation.
- A delivery container must verify the production dependency closure: an MF runtime externalized by Next has to resolve straight from the application package, and a zero-build package's `main` script must not be missing from the install. Site configuration loads on first use after Setup — an install-time failure must not be cached forever. Working from a template or a local `node_modules` proves nothing about the image.
- When the browser mapping selects `mosaic.storage` (or `platform.storage` in a legacy projection), a `storageArea` adapter is mandatory (the reference template uses localStorage). An identity switch clears the old scope per app/realm/user; omitting the adapter or skipping `forgetUser` only hides the failure. Next pages must provide the application's own per-request CSP nonce, and hydration/CSR must be verified for real — records in SSR HTML do not mean the client ran.
- The application owns its own database/media persistence, install idempotency and restart recovery. The reference install endpoint has no remote identity protocol, so the raw service port must stay restricted; never expose it as a public admin API.

## Finish with real behavior

Run the application's model/migration tests first, then in a standalone temporary platform environment execute the real sequence: registration → admin CRUD/publish → public HTML/API reads → permission denial → process restart → disable. Keep necessary screenshots and non-secret evidence. Cover the user's chosen functionality and failure recovery; a mock, a read-only page or the existence of this SKILL.md is not a closed loop.

The general reference can be run with:

```sh
MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PHASE=app MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
```

Build Core and the SDKs you use first. After changing the application's business model, extend its real acceptance instead of assuming the reference scenarios cover new business. Finally sync callers, documentation and specs, run `pnpm check:docs` and `git diff --check`, and record real limitations. Full backup, AI translation, deferred businesses and the module loader are not automatically in scope for this task.

The generated flow's own acceptance runs with `MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node scripts/app-skill-acceptance.mjs`; it discovers the generated application from its temporary running origin and cleans up the temporary packages it created.
