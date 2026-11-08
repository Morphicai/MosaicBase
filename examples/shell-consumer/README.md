# Minimal Mosaic Shell application

A standalone Next consumer that reads Core entries through the real MF from both SSR and the browser — pages never import domain SDK implementations directly. Public pages consume only HTTP and entries and make no Auth requests; the optional `/auth` page consumes the mapped Auth and storage modules. Styling belongs to the application example.

## Build

Run from the repository root with the Node/pnpm versions pinned in the root package.json:

```sh
pnpm install --frozen-lockfile
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/auth-sdk build:mf
pnpm --filter @mosaic-base/shell-consumer-example build
```

Only the browser MF is copied into `public`. Node artifacts are served from a separate loopback source or an internal artifact address. Next pages/RSC build locally; MF delivers the SDKs.

## Local integration

1. In an initialized Core, create the `portal` namespace and the relative key `greeting`, with Chinese and English entries maintained. `MOSAIC_SHELL_NAMESPACE` selects another existing namespace instead.
2. Run `node examples/shell-consumer/scripts/serve-node-mf.mjs` and note the Node MF loopback address. The build produces both the default entries MF and an example custom MF, and both call the real Core.
3. In the admin console's **Services → MF & applications**, register the per-surface browser/node modules: Shell `./runtime`, HTTP `./http`, entries `./sdk`. Browser manifests come from this application at `/mf/shell/`, `/mf/i18n/` and `/mf/custom/`; node manifests come from the same paths as step 2. Every address ends with `mf-manifest.json`.
4. Register the owning service for this application, explicitly grant `shell-config:read`, and create the application's per-surface Shell/capability mappings (`platform.http`, `i18n.messages`). The service's derived key is provided by the deployer through the existing service identity mechanism — it is never typed into an MF form and never sent to a browser.
5. Give the application process the configuration below, then run `pnpm --filter @mosaic-base/shell-consumer-example start` and open local port 8182 (`dev` uses the same port). Startup fails when configuration or permission is missing — there is no fallback to hardcoded default mappings.

| Variable | Value |
| --- | --- |
| `MOSAIC_SHELL_API_URL` | Absolute Core API base, e.g. `http://127.0.0.1:8084/api` locally; never sent to the browser |
| `MOSAIC_SHELL_APP_ID` | Application ID configured in the admin console; default `shell-example` |
| `MOSAIC_SHELL_SERVICE_KEY` | Registered service key that owns this application |
| `MOSAIC_SHELL_SERVICE_IDENTITY_SECRET` | The service's own derived secret, injected server-side through protected configuration only — never in public variables or MF addresses |
| `MOSAIC_SHELL_NAMESPACE` | Entries namespace; default `portal` |
| `MOSAIC_SHELL_NODE_MF_PORT` | Optional Node source listen port; a random free port is used when omitted |

Visit `/` or `/?locale=zh-CN`. The SSR region is a snapshot for the current request, the browser reuses that data initially, and switching language actually calls the SDK. "Clear cache and reload" refreshes only the browser region; SSR updates on the next request.

At startup, Node reads the official bootstrap with the service identity/grant/owner and stores the same batch's browser projection; the first hydration after an SSR refresh still uses that projection. "Restart application" reads the latest browser configuration explicitly — a Node-side update requires restarting the host. A pure browser startup reads the public bootstrap directly. There is no published snapshot/version check, no hot replacement, no default site navigation and no business table. The optional `/auth` example uses real platform identity; configuration is in the next section.

## Optional Auth example

For the same application, map browser/node `auth.client` to the `./sdk` at `/mf/auth/mf-manifest.json` (the Node address still comes from the internal MF source), and additionally select `platform.storage` for the browser → Shell `./storage`. In the admin console, configure, enable and publish the built-in username/password source for the `default-client` project, then register your own test users under that project's policy — there is no shared account or password. Restart Next and open `/auth`.

The page renders the server identity with the per-request Node Auth SDK and continues with the selected browser instance; AuthUI receives only that instance. Signing out or switching identity rebuilds the Shell, clears the old user's cache and keeps this application's public preferences. Renewal happens only at the writable `/auth` proxy boundary, and the returned cookie goes to both this SSR pass and the browser. The Auth API proxy keeps multiple `Set-Cookie` headers and verifies the writing origin. The public `/` and the entries proxy carry no user credentials and never call Auth.

Authentication adapters, identity scope and failure handling are covered by [AuthSDK](../../packages/auth-sdk/README.md). [Mosaic Site](../../packages/default-site/README.md) is the default Shell-based main site; this project demonstrates minimal integration only and does not host marketing pages.

## Isolated acceptance

Core must have build output that matches the current source — build it first if needed. The repository has pre-existing type debt, so a successful emit does not mean a type-clean build. The script reuses the real AppModule, migrations, guards and the existing isolated host: **do not start the legacy test suite's full E2E or connect to a real MySQL/object storage.**

```sh
node examples/shell-consumer/scripts/acceptance.mjs
```

The acceptance creates a standalone Core/SQLite, Node MF, Next production consumer and admin console, then runs Setup/admin sign-in, real entries API, admin registration/replacement, a new capability, read-only denial, per-surface authorization, enable/disable and Core/host restarts. It closes the processes it started and removes its temporary SQLite/media/log files. Core ignores the local `.env`, generates credentials only for this run, and admin sign-in exercises the real protection policy — no fixed verification code and no login bypass. It never touches the demo database, accounts or media.

Build the admin console into a separate output directory first so daily development artifacts are not overwritten:

```sh
MOSAIC_ADMIN_OUTPUT_DIR=.next/federation-p2 pnpm --filter @mosaic-base/admin build
node examples/shell-consumer/scripts/acceptance.mjs
```

MySQL behavior of the new configuration tables is checked separately with a throwaway `mysql:8.4` container (Docker and that image required); the script generates temporary credentials, never prints them, and removes the container and volume at the end:

```sh
node examples/shell-consumer/scripts/mysql-acceptance.cjs
```

That proves only the new migration/configuration service behavior on MySQL, not the whole Core/MySQL production combination.

Results and desktop/390px screenshots land in the git-ignored `artifacts` directory, covering per-surface assets, Node registration aliases, real updates, language races, 503 recovery and hydration. Run type checking separately:

```sh
pnpm --filter @mosaic-base/shell-consumer-example typecheck
```

It covers contract extensions plus error/unknown-capability rejection. The main site, the Notes business and the production combination each have their own [acceptance records](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/verification-p6.md); out-of-repo artifacts and public-network deployment still need their own acceptance.

Auth/MF acceptance uses a separate set of temporary SQLite files, accounts and sessions:

```sh
pnpm --filter @mosaic-base/core exec tsc -p tsconfig.build.json
node examples/shell-consumer/scripts/build-auth-test-mf.mjs
node examples/shell-consumer/scripts/auth-acceptance.mjs
```

The script verifies real local password registration/sign-in, SSR/renewal cookies, two users and anonymous access, cross-tab sign-out, protected API rejection, old-user cache clearing, and a deployment-selected Node MF driver driving real Core transactions/sessions. The test driver comes from its own Node MF build and is not selected by the default deployment; its signature proves a local test upstream, not a real cloud provider. The script injects only a random test signing key into the isolated Core, cleans up its own database/media/processes at the end, and never reads demo-environment secrets. Results and screenshots go to `artifacts/auth-p3`, which is not committed.
