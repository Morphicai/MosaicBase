# Package and technical identifiers

The product is Mosaic Base (short: Mosaic) and the copyright holder is Morphix. Owned named sub-packages use `@mosaic-base/*` and the root project is `mosaic-base`. These are the real package names of the repository and its build artifacts — they do not mean that public npm packages or scope publication have been accepted.

## Package names

| Old package name | Current package name | Source location |
| --- | --- | --- |
| morphixai-cms | mosaic-base | [root manifest](../package.json) |
| nest-service | @mosaic-base/core | [Core](../packages/optimus-api/package.json) |
| optimus-next | @mosaic-base/portal | [Portal](../packages/optimus-next/package.json) |
| optimus-ui | @mosaic-base/legacy-admin | [retained legacy admin](../packages/optimus-ui/package.json) |
| reference-site (packages/mosaic-site) | @mosaic-base/default-site (packages/default-site) | [default site](../packages/default-site/package.json) — the platform default front end, not a sample |
| shell-example (examples/mosaic-shell) | @mosaic-base/shell-consumer-example (examples/shell-consumer) | [Shell consumer example](../examples/shell-consumer/package.json) — "Shell" alone refers to @mosaic-base/shell, the MF runtime library |
| `@optimus/` suffix | `@mosaic-base/` with the same suffix | shared SDKs, providers, services and nested admin apps keep their suffix |

The existing `@mosaic-base/admin` and `@mosaic-base/notes-example` keep their names. Source imports, workspace/file dependencies, pnpm/npm lockfiles, package selectors and current documentation all use the new names; there is no delegating package under the old scope. Legacy E2E metadata that is `type=module` only is not a named workspace package.

Source directories are still referenced by their real paths, for example `packages/optimus-api`. Package name, file path, service catalog key and CLI command are different identifiers — none can be derived from another. After installation everything builds and resolves under the new scope; renaming does not upgrade third-party dependencies and does not touch operational databases, images or secret values.

```sh
pnpm check:packages
node --test scripts/check-package-names.test.mjs
pnpm --filter @mosaic-base/client-sdk build
pnpm --filter @mosaic-base/portal test
```

## Module names in the headless foundation design

These names correspond to the [design record](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md). Mosaic Shell already has its own project/package plus browser and Node MF runtime entries, and the default site and Notes consume SDKs through it; out-of-repo and public delivery are still verified separately.

| Module | Name and technical identifiers | Responsibility |
| --- | --- | --- |
| Standalone customer-facing foundation | Mosaic Shell; `@mosaic-base/shell`, `packages/shell` (workspace package created; public distribution not yet accepted) | MF provider/compositor, default base capabilities, single SDK entry point and application integration; presentation selected on demand |
| Server-side web entry | Portal Server / Web Gateway; the existing `@mosaic-base/portal` is reused | Same-origin API proxy, cookie handoff, page/asset routing; separates the customer-facing responsibility out of the current hybrid Next project |
| In-Core service entry | Core Gateway, currently an in-Core module | Resolves scope/plane/target from the service catalog and enforces entry governance |

"Host" remains a neutral runtime term for the browser or Node side. The overall product stays Mosaic Base; the previously retained Morphix Shell name is not used. Implementations and public distribution are accepted against real artifacts — a planned package name does not mean it is installable.

## Optimus legacy: where it is and how it changes

The table separates display copy, public interfaces and runtime identity. Runtime currently uses the identifiers in the left column; when a target name lands, real callers are migrated and verified in the same change, with no compatibility entry point under the old name.

| Category | Current instances and source | Target and how it changes |
| --- | --- | --- |
| Display brand and developer hints | Optimus titles/wording in some old comments and example titles | Product copy becomes Mosaic Base, compact contexts Mosaic. Display text unrelated to APIs/data can be cleaned up first; historical design and acceptance records keep their original wording |
| CLI and local commands | the `optimus` bin in the [CLI manifest](../packages/optimus-cli/package.json), its [entry point](../packages/optimus-cli/bin/optimus.mjs) and the root `optimus` script | The package is already `@mosaic-base/cli`; the next stage renames the bin, root script, help text and examples to `mosaic`, removes the old command entry and verifies real command parsing |
| SDK public exports | `OptimusClient`/`OptimusClientOptions`/`createOptimusClient` in the [business SDK](../packages/client-sdk/src/index.ts); `OptimusServerSdk`/`OptimusServiceClient` in the [server SDK](../packages/server-sdk/src/index.ts) | Become `MosaicClient`/`MosaicClientOptions`/`createMosaicClient`, `MosaicServerSdk`/`MosaicServiceClient` and so on, migrating all types, constructors, the 12 documentation example sections and tests together; duplicate SDKs and dead callers are audited first, and no name-delegating layer is created |
| Environment variables | `OPTIMUS_INTERNAL_CALL_SECRET` in the [CMS template](../.env.cms.example); `OPTIMUS_API_URL`/`OPTIMUS_CLI_*` in [CLI config](../packages/optimus-cli/src/core/target.mjs); Portal's `NEXT_PUBLIC_OPTIMUS_*` | Use `MOSAIC_*`, keeping `NEXT_PUBLIC_` for browser variables. Injectors, containers, SDKs, SSR and browser builds migrate together; protected local configuration migrates its keys separately — secret values never change and never enter Git or logs |
| HTTP and cross-window protocol | `x-optimus-*` in the [Server SDK](../packages/server-sdk/src/index.ts); `optimus:ready`/`handshake`/`token` in the [embed SDK](../packages/admin-embed/index.js); Gateway and proxy verification | HTTP uses `x-mosaic-*`, messages use `mosaic:*`. Host, sub-application, signer, verifier, proxy, CORS and distributed UMD assets switch together, then origin, renewal, disable and rejection paths are re-verified |
| Build and image names | `docker:build` in the root package.json still contains `-t optimus`; the retained Compose also uses Optimus naming | Image names standardize on `mosaic-base`, together with build scripts, Compose, CI and release notes. Image tags, service discovery keys and persistent volume names are audited separately so a brand rename never orphans an existing volume |
| Paths and service identity | `packages/optimus-api`, `optimus-next`, `optimus-ui`, `optimus-cli`; application keys in [port allocation](../config/port-allocation.json), the service catalog and `.well-known/optimus-manifest` | Directories may be renamed to `mosaic-*` independently, but Docker COPY/WORKDIR, scripts, TypeScript config and documentation must move with them, and protected configuration, SQLite/media paths and volume mounts must be re-checked so the deployment does not start up as an empty site with the original data and secrets. Service keys and the manifest path must migrate together with registration, discovery, authorization, cache and the actual deployment; this round keeps the existing paths and identities |
| Cookie, browser and CLI state | the `optimus:appId` prefix in the [business SDK](../packages/client-sdk/src/index.ts), the invalidation notice in [AuthSDK](../packages/auth-sdk/src/browser.ts), the [legacy theme](../packages/optimus-ui/public/index.html) and the CLI's `.optimus-cli` directory | New state uses the `mosaic` prefix. First list which state can be cleared and which re-logins or preference resets that causes; since this project is not yet live, scope test-data rebuilds accordingly — no backfill or dual-read for old test sessions |
| Cryptographic domain and authentication contract | service signing in [service-token.service.ts](../packages/optimus-api/src/system/auth/service-token.service.ts) and the Server SDK: `optimus-service-token-v1`, `optimus-internal`, `iss=optimus`; provider protocol, proof `typ` and issuer | Handled as its own identity-chain change. Salt, audience and issuer participate in derivation, verification and identity uniqueness — changing the string outright would break existing credentials or mappings. Define impact, rebuild scope and simultaneous issue/verify migration first, then re-verify cross-service and authentication scenarios |
| Frozen material and external addresses | `docs/history`, OpenSpec archives, version maps, old design assets, existing GitHub repository URLs | Historical names stay for traceability and are not replaced with the current brand. Repositories, domains and registry publication involve external resources and access rights and are decided separately; documentation keeps using sources that actually work |

Database tables keep the `op_*` prefix — tables are not renamed for a brand change. Morphix and morphix-foundation are the copyright holder / an independent technical foundation and are not part of this Optimus cleanup.

## Follow-up order and acceptance

1. Display brand, CLI and SDK exports: rename along the call chain, then verify CLI help and real requests, SDK compilation/resolution, documentation examples and application consumption.
2. Configuration and transport protocols: migrate every producer, consumer and deployment configuration together, then run the existing authentication, Gateway, embed and SSR/CSR regressions.
3. State and identity naming: define how test data, login state, derived keys and identity mappings are handled before implementing; verify restart and rejection paths afterwards. Package-name migration acceptance is never proof that identity migration passed.
4. Source directories and external distribution: once technical references are stable, verify clean builds, containers and standalone consumers; public npm, images and repository/domain follow the [release guide](RELEASING.md).

Each new iteration closes through its own OpenSpec change; current and deferred items live in [TASKS](../TASKS.md). The package naming check only constrains packages and local dependencies — it does not replace the runtime identity, deployment and public release acceptance described above.

The current [package namespace spec](../openspec/specs/package-namespace/spec.md) governs real manifests and callers; the actual checks and limits of this migration round are recorded in the [acceptance archive](../openspec/changes/archive/2026-10-16-mosaic-package-namespace/verification.md).
