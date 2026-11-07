# Developer kit: build outside the repository

The developer kit creates standalone applications and SDK extensions without a checkout of the Mosaic repository. It contains real SDK tarballs, type declarations, bootstrap glue, browser/Node MF builds, generators, licenses and an integrity manifest. It is a local delivery artifact: nothing has to exist on public npm for it to work (installing third-party dependencies still needs registry access).

## What you get

| Item | Purpose |
| --- | --- |
| SDK tarballs + declarations | Shell, AuthSDK/AuthUI, ClientSDK, ServerSDK, admin-embed, brand/site-contract/permission — installed locally by path, never from a registry |
| `create-app.mjs` | Generates a standalone business application with its own SQLite tables, transactional migrations, public records and private user CRUD |
| `create-consumer.mjs` | Generates a second, independent Next consumer that installs your packed business SDK |
| `manifest.json` | Records the source commit, whether the source was dirty, whether a build ran, package versions, SHA-256/SHA-512 digests, and the dependency/license inventory used at build time. It is provenance, not a consumer lockfile — consumers always generate their own `pnpm-lock.yaml`. |
| `install.json` | Relative tarball paths for direct dependencies, parent-scoped overrides for internal transitive dependencies, plain version ranges for peers. If you copy the kit into a subdirectory of your project, adjust the relative paths; do not turn everything into a global `file:` override, or pnpm writes absolute install paths into peer declarations. |

## Build the kit

Maintainers build it from the repository root with dependencies installed; the output must be a new directory:

```sh
node scripts/build-developer-kit.mjs --out /tmp/mosaic-developer-kit
```

Build from committed source for a real delivery. The debug flag `--skip-build` produces a kit the generators cannot use.

## Generate an application

Copy the kit anywhere and generate the project outside any pnpm workspace:

```sh
node /tmp/mosaic-developer-kit/create-app.mjs --key my-journal --scope journal --out /tmp/my-journal
cd /tmp/my-journal
pnpm install
pnpm test
pnpm build
pnpm typecheck
pnpm pack:sdk
```

The generator reads no environment secrets, registers no service and never overwrites an existing target. Keys and scopes are lowercase slugs: up to 33 characters for the key, up to 44 for the scope.

The generated project keeps the internal tarballs and their integrity manifest in its own `vendor/mosaic` directory, and root-level pnpm overrides make every internal dependency resolve from that one set of artifacts — nothing borrows the platform's `node_modules`. Do not delete the overrides and assume those versions are published anywhere.

The template's records model (publications plus user-private records) is a replaceable starting point, not a product requirement. The application never connects to the platform database. Its `sdk/` directory is a separate package: `pnpm pack:sdk` writes the real tarball to `artifacts/`.

## Build your own SDK and a second consumer

Consume the tarball you just packed to create an independent Next consumer:

```sh
node /tmp/mosaic-developer-kit/create-consumer.mjs --key my-reader --scope reader \
  --sdk /tmp/my-journal/artifacts/mosaic-base-my-journal-sdk-0.1.0.tgz \
  --business-scope journal --out /tmp/my-reader
cd /tmp/my-reader
pnpm install
pnpm typecheck
pnpm build
```

The SDK package ships types; at runtime the consumer picks up the `<business-scope>.records` capability through Shell's selected MF instead of instantiating a default business client. SSR creates a Shell per request with the current user's cookies and disposes it afterwards; when the browser principal changes, stale snapshots and request results are cleared. The consumer pins its own TypeScript toolchain and keeps strict checks; the business SDK builds with the kit's toolchain. The two do not have to use the same compiler version.

The consumer template reuses the same reference Records SDK contract. If you change the business model, update your own SDK declarations, capability name and consuming pages — the template does not infer an arbitrary npm package's interface.

When `platform.storage` is selected, the host must pass a `storageArea` adapter. The browser template uses the localStorage the Shell isolates per app/realm/user; an identity switch still has to clear the previous user's scope, so neither omitting the adapter nor skipping the cleanup is acceptable. The Node template does not select that capability and does not depend on browser storage.

## Deploy and register

The generated project includes a Dockerfile, a `.dockerignore` that excludes private files, and `registration.json`. Generate your lockfile first, then `docker build`. Business containers persist `/data`; the sub-application's raw port stays on the private network only. Next runs a custom server that verifies Gateway signatures — it is not mixed with Next's standalone output — and the image keeps the production MF runtime dependencies.

Next pages create a per-request CSP nonce before rendering and set both request and response policy so hydration scripts receive the nonce; `script-src` never allows arbitrary inline script. MF scripts load from trusted script with `strict-dynamic`, and manifest/API connections allow only the origins the application's own public MF mapping exposes. If your chunk or API origins change, adjust your application's policy — never relax Core's API policy. Records appearing in SSR HTML prove nothing about hydration or MF execution in the browser.

Configure these variables through a protected environment (names only — values never appear in docs, code or the browser):

| Variable | Applies to |
| --- | --- |
| `MOSAIC_<SCOPE>_API_URL` | All generated services: absolute platform API base |
| `MOSAIC_<SCOPE>_SERVICE_KEY` | The registered service key that owns the application |
| `MOSAIC_<SCOPE>_IDENTITY_SECRET_FILE` | File path to this service's own derived identity secret (or `MOSAIC_<SCOPE>_IDENTITY_SECRET` in a protected process environment) |
| `MOSAIC_<SCOPE>_AUTH_REALM` | Login realm used by the application |
| `MOSAIC_<SCOPE>_DATABASE_PATH` | Business applications only |
| `MOSAIC_<SCOPE>_BUSINESS_SCOPE` | Consumers only: the business scope they read through MF |

Each service receives its own derived key and never the platform master key. Distribution rules are in [third-party onboarding](THIRD_PARTY_ONBOARDING.md).

An operator who already holds the master key inside the Core container can run the existing delivery command, for example `node /app/deploy/runtime/export-identity.mjs my-journal /tmp/my-journal-identity`. It only creates a new `0600` file and prints nothing; hand the file over through a protected channel or a Secret Store, then delete the one-time copy. A Next consumer's own service key is delivered separately and does not reuse the business service's identity. When mounting the identity file, make sure the container's runtime UID can read it and other users cannot; never bake it into an image or a Git commit, and never `cat` it into an agent log.

Replace the address placeholder in `registration.json` with the real private address, register the business Zone and the standalone admin entry, then register the consumer's Zone. In the admin console, the MF manager configures each application's browser/Node Shell, HTTP, Auth and domain capabilities, sets the service owner and grants only the grants that are actually needed. Business browser assets are served at `/<scope>/mf/{shell,auth,content,records}/mf-manifest.json`; Node assets at the private `/_mosaic/mf/node/{shell,auth,content,records}/mf-manifest.json`. Shell exports `./runtime`, HTTP exports `./http`, Auth and domain SDKs export `./sdk`, and site configuration exports `./site`. The consumer's domain MF comes from the business service — the consumer does not deploy its own copy.

The business install endpoint accepts only raw private-network service requests: it rejects browser origins and Gateway contexts, and it cannot be reached by bypassing through a public Zone. The platform pulls the declaration and runs the idempotent install on the private network. This simple protocol adds no remote installer identity, so the raw service port must stay private.

Saving an address is not the same as loading successfully. A missing manifest or export must fail loudly. After changing a mapping, fully refresh the browser and restart the Node host, then verify real-user CRUD and two-user isolation. Wildcard page/API routing, opaque admin, renewal and disable rules follow the [application integration guide](APPLICATIONS.md).

## Verification

```sh
node scripts/developer-kit-acceptance.mjs
```

This checks the artifacts, generation, standalone install and compilation. It needs no staging environment and no cloud credentials, and it does not replace a runtime acceptance of the standalone containers.

For a full isolated acceptance, maintainers run `node scripts/build-cms-images.mjs`, pass the generated project directory and the platform build-state to `node scripts/external-application-images.mjs`, and then run `node scripts/production-install-acceptance.mjs` against the resulting external build-state. Those scripts use only their own temporary environment and credentials, clean up their containers and volumes, and keep a redacted report.

## Delivery matrix

| Area | Current scope |
| --- | --- |
| Platform packages | Shell, AuthSDK/AuthUI, ClientSDK, ServerSDK, admin-embed, plus brand/site-contract/permission — 9 packages; `platform-client` is built separately |
| Business SDK | Standalone package, real tarball, type declarations, factories that inject HTTP, browser/Node MF |
| Consumers | Out-of-repo business applications and independent Next consumers, each with its own install, lockfile, production build and container |
| Runtime | Zone/API/controlled admin, SSR/CSR with request identity isolation, missing module/export failure and explicit recovery |
| Updates | Own image and MF builds, manual mapping replacement, browser refresh/Node restart, retained business volumes and disable isolation |
| Verified environments | Local dual HTTPS, Linux arm64, Node 22, SQLite/local storage, no Redis by default; consumers hold no persistent business data |
| Out of scope for now | Public npm/image releases, customer servers or public Zeabur, additional runtime combinations and real cloud authorization — not covered by the local acceptance above |
