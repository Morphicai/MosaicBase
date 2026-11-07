# Optimus CLI

A single-package CLI for developers and agents that call the current dev Gateway. The package is `@mosaic-base/cli`; `optimus` is its bin. Agents compose API calls and judge the business result themselves — this package supplies the HTTP call, the calling identity, cookie sessions and redacted output.

## Use

Node 22+. After installing the workspace, build its dependencies first:

```bash
pnpm --filter @mosaic-base/auth-sdk build
pnpm --silent optimus --help
pnpm --silent optimus api call GET /api/health --json
pnpm --silent optimus auth methods --realm default-client --json
```

The commands also run directly: `node packages/optimus-cli/bin/optimus.mjs ...`. The source is Node ESM, so this package needs no build step. New domain commands belong in `src/commands/` and are registered explicitly by `src/cli.mjs`.

## Target and identity

| Configuration | Default / purpose |
| --- | --- |
| `OPTIMUS_CLI_ORIGIN` | `http://localhost:8084`; when unset, the origin is taken from `OPTIMUS_API_URL` |
| `OPTIMUS_CLI_TARGET` | `dev`, the label of the call target |
| `OPTIMUS_CLI_STATE_DIR` | `~/.optimus-cli`, the short-lived local session directory |
| `--as NAME` | Defaults to `anonymous`; each named actor keeps its own session |
| `--bearer-env KEY` | Injects a Bearer for this named actor's request only; the injected value is never persisted |

Request paths are rooted at the Gateway origin — for example `/api/auth/session`, `/admin/order/products`, `/internal/order/health`. API requests never accept an absolute URL for another host and never follow a 302. A service Bearer can be minted by the existing server-sdk and injected through the environment; there is no separate service-token issuance command in this version.

Cookies and admin-login Bearers for named actors are stored in files separated by **target + origin + actor**. The directory mode is `0700`, files are `0600`, local sessions live for at most 24 hours, and the server cookie's domain/path/secure/expiry are respected. Concurrent commands for the same actor serialize through a file lock and error out after 3 seconds of waiting.

```bash
pnpm --silent optimus auth session --as user-a --json
pnpm --silent optimus session show --as user-a --json
pnpm --silent optimus auth logout --as user-a --json
pnpm --silent optimus session clear --as user-a --json
OPTIMUS_BROWSER_CDP_URL=http://127.0.0.1:9222 pnpm --silent optimus session import-browser --as google-user --json
```

`auth logout` revokes the platform session on the server; `session clear` only removes local cookies/Bearer and does not mean the remote token was revoked. A forcibly killed process can leave a `.lock` file behind for that actor — confirm the original command has finished, then delete the lock file and retry.

`session import-browser` brings the current Gateway platform cookie from a normal Chrome profile back into the CLI and verifies the identity against the Gateway. A session is saved only when `data.imported` is true; a failed verification keeps the previous actor. It never reads other sites' cookies, never reads admin `localStorage` Bearers and never closes the user's browser. The CDP endpoint must be loopback, and incognito contexts are not supported in this version.

## Request bodies and headers

```bash
pnpm --silent optimus api call POST /api/your-endpoint --as user-a --body-file ./request.json --json
# or --body-stdin for JSON on stdin; --body-env KEY reads an injected JSON environment variable.
# --body-template FILE substitutes {"$env":"KEY"} fields with process-injected values; the template file holds no secret.
pnpm --silent optimus api call GET /api/your-endpoint --header 'X-App-Id=sample' --json
```

Supported methods: GET, POST, PUT, PATCH, DELETE, HEAD and OPTIONS; request bodies are JSON in this version. Sensitive headers go through `--header-env NAME=ENV_KEY`; Authorization and Cookie are managed by the calling identity. There is no convenience command yet for file upload or SSE.

## Auth shortcuts

Credentials are only injected through morphix-env: the CLI takes environment *variable names* and never a plaintext `--password` or `--token`:

```bash
mx-env run --no-global -f .env.auth-e2e.local -- node packages/optimus-cli/bin/optimus.mjs \
  auth admin-login --as admin --account-env AUTH_E2E_ADMIN_ACCOUNT \
  --password-env AUTH_E2E_ADMIN_PASSWORD --json

pnpm --silent optimus api call GET /api/auth/control/summary --as admin --json

mx-env run --no-global -f .env.cli.local -- node packages/optimus-cli/bin/optimus.mjs \
  auth password --as user-a --identifier sample-user --identifier-kind username \
  --password-env OPTIMUS_TEST_PASSWORD --realm default-client --connection username-password --json

pnpm --silent optimus auth refresh --as user-a --json
pnpm --silent optimus auth begin --realm default-client --connection google-main --as user-a --json
```

A normal admin login submits only account and password; when the server demands a challenge, the CLI fetches and computes a real ALTCHA proof — no fixed code and no environment bypass. `auth password` reuses the Auth SDK's config lookup, begin, complete and session flow, and the reported `calls` keep the actual HTTP result of every step. `auth begin` only starts the authorization and returns the URL; it does not complete a real Google login on the user's behalf.

## Results and exit codes

`--json` prints `target`/`origin`/`actor`/`method`/`path`/`transportOk`/`httpStatus`/`businessCode`/`requestId`/`durationMs`/`data`/`message`/`cookieChanges`. Compound commands add `calls` and the SDK `error`. Output never contains passwords, tokens or cookie values — cookie changes are reported as name, action and security attributes only. Password length policy is preserved, the public `state`/`nonce` of an OAuth authorize URL stay intact, and callback authorization codes and proof values in signed URLs are redacted.

| Exit code | Meaning |
| --- | --- |
| 0 | The HTTP exchange completed, including a server 4xx/5xx — check `businessCode`, `error` and the business data for the real outcome |
| 1 | Argument or local session read error |
| 2 | The network request did not complete or timed out |
| 3 | An explicit `--expect-status N` did not match |

```bash
pnpm --silent optimus api call GET /api/client-user/me --as anonymous --expect-status 401 --json
```

The CLI never retries writes automatically, never refreshes an expired identity on an arbitrary request and never creates or deletes business resources on its own. The agent chooses the next step from the actual response; there is no fixed scenario engine or CI gate in this package.

Full setup for Google, plan/apply, real authorization, importing the session back into the CLI and toggling it on and off is in [GOOGLE_SETUP.md](GOOGLE_SETUP.md).

## Verify locally

`pnpm --filter @mosaic-base/cli test` starts a controlled HTTP fixture and drives several real CLI subprocesses to verify cookie persistence, actor/target isolation, admin Bearer handling, HTTP errors, timeouts, request bodies, redirects, redaction and local state recovery. It validates the CLI itself — not an external Google login or every business API.

## Acceptance against real providers

`scripts/auth-provider-real-e2e.mjs` drives the platform's configuration, check, trial-login, publication and session endpoints through the CLI's named actors. Provider authentication happens over real HTTP and in a real browser; the script does not load value files itself, so inject them at run time with mx-env:

```sh
mx-env run --no-global -f .env.auth-e2e.local -f .env.auth-provisioning.local -- node scripts/auth-provider-real-e2e.mjs
```

`AUTH_E2E_PROVIDERS` selects `auth0,supabase`; the test RP reuses the existing secret unless `AUTH_E2E_ROTATE_AUTH0_SECRET=true` rotates it deliberately. Current dev has passed configuration → authentication → session → suspend/revoke for both; Supabase uses a temporary user that is cleaned up, and its token exchange is not the front-end social button flow. Real Google callbacks still depend on user authorization; recorded runs live in [docs/history](../../docs/history/auth/records/AUTH_EXTERNAL_PROVIDER_ACCEPTANCE_2026-10-01.md).

## Local admin password recovery

A deployer can run this on a server that can reach the Core SQLite file:

```sh
mx-env run --no-global -- node packages/optimus-cli/bin/optimus.mjs admin reset-password <account>
```

The command prefers `SQLITE_DATABASE_PATH` (an absolute path is recommended) and otherwise resolves the database from `DATA_DIR`/`SQLITE_FILENAME` under the current working directory; it never creates a database that does not exist. Remote MySQL/PostgreSQL accounts cannot be recovered this way.

On success it returns `temporaryPassword`, `expiresAt` and `requiresPasswordChange: true`; ordinary terminal output shows only the randomly generated temporary password for this run. The command stores the new salt/hash, applies a 60-minute validity window and the forced-change flag, and increments the credential version so existing admin identities stop working — disabled accounts are refused.

Sign in to the admin console with that password: the user is routed only to `/recover` and has a restricted session of at most 15 minutes to set a different password. Signing in again is allowed before the change, and the first successful change consumes the recovery grant and revokes the old recovery identity. Do not save command output to a public log. The account recovery column is created by Core's startup migration, so run the current version's migrations first — the command neither creates the schema nor adapts to an old database.
