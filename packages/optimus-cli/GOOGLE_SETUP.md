# Closing the Google configuration loop with the CLI, up to a working login

> 2026-09-29: The CLI configuration template and the browser-session hand-back are implemented and verified; this machine still has no source for a Google Client ID/Secret, so a real Google login still awaits actual configuration.

## What is already known and which fields must be filled in manually

| Item | Actual status / action |
|---|---|
| Local platform | Gateway `http://localhost:8084`, Realm `default-client`, currently exposing only `username-password` |
| Local super administrator | A read-only inventory confirms the valid account is `auth-demo-admin`; no password source is available. Configure that account and its real password in the environment keys below; do not reset the account |
| Google Web OAuth Client | This machine has no Client ID/Secret source yet. Pick an existing Web Client in an accessible Google Cloud project, or create a new Web Client |
| Google authorized redirect URI | Must be configured as `http://localhost:8084/api/auth/callback`, exactly matching the CLI template used here |
| Google test account | The user completes sign-in and consent in the browser; if the Google project restricts test users, add that account to the allow-list |
| Auth0 Management API | Existing credentials can read the configuration; the `google-oauth2` Connection has no Application enabled, and the API does not return the upstream Google Client ID/Secret, so whether the response contains a Secret is not by itself evidence that it is configured or not |
| Supabase | The public Auth settings confirm that Google and Azure/Microsoft are both disabled; this round completes the direct Google path first |
| MCP | No Auth0/Supabase/Google Cloud tool is available, and Chrome MCP is not connected, so we cannot claim to have read the browser's login identity |

All missing local inputs are collected in `.env.auth-e2e.local`; fill them in with the morphix-env editor:

```text
AUTH_E2E_ADMIN_ACCOUNT = auth-demo-admin
AUTH_E2E_ADMIN_PASSWORD = real password of the current dev super administrator
OPTIMUS_GOOGLE_CLIENT_ID = Google Web OAuth Client ID
OPTIMUS_GOOGLE_CLIENT_SECRET = Secret of that Client
```

The block above only describes the fields; the Secret must never go into command arguments, code, templates or chat. Editor command:

```bash
mx-env edit --no-global -f .env.auth-e2e.local --source __mx_legacy_local
```

The Google Client is configured in [Google Auth Platform Clients](https://console.cloud.google.com/auth/clients). An exact callback match is a [protocol requirement of Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect). When Auth0's Google path is configured later, the Google callback is Auth0's `/login/callback` and only the Auth0 Application callback is this platform's `/api/auth/callback`; the [Auth0 documentation](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/google) describes both layers. Supabase Google uses the project's `/auth/v1/callback`, see [Supabase Google configuration](https://supabase.com/docs/guides/auth/social-login/auth-google). The three paths must not mix callback addresses.

## 1. CLI administrator login and reading the control plane

```bash
mx-env run --no-global -f .env.auth-e2e.local -- node packages/optimus-cli/bin/optimus.mjs \
  auth admin-login --as admin --account-env AUTH_E2E_ADMIN_ACCOUNT \
  --password-env AUTH_E2E_ADMIN_PASSWORD --json

pnpm --silent optimus api call GET /api/auth/control/summary --as admin --expect-status 200 --json
pnpm --silent optimus api call GET /api/auth/onboarding/catalog --as admin --expect-status 200 --json
```

The agent checks the HTTP status and business `code`, whether the user is a super administrator, and whether `google-main` already exists. When it exists, update it through the control plane's configuration/status/binding endpoints instead of creating the Connection twice. If the server requires a login challenge, the CLI fetches and solves the ALTCHA proof itself — no captcha flags are involved.

## 2. CLI Plan → Apply

[`examples/google-plan.json`](examples/google-plan.json) contains only public fields and environment-variable references:

```bash
mx-env run --no-global -f .env.auth-e2e.local -- node packages/optimus-cli/bin/optimus.mjs \
  api call POST /api/auth/onboarding/manual/plan --as admin \
  --body-template packages/optimus-cli/examples/google-plan.json --expect-status 201 --json
```

The agent verifies the returned `runId`, `plan.version`, public preview and actions. The plan pins `realmKey=default-client`, `connectionKey=google-main` and `isDefault=false`; that binding does not replace the current default password entry.

Pass the public runId/version returned here into Apply; the two placeholders below must be replaced with the actual results of this plan:

```bash
OPTIMUS_AUTH_ONBOARDING_RUN_ID='<runId>' OPTIMUS_AUTH_ONBOARDING_PLAN_VERSION='<plan.version>' \
mx-env run --no-global -f .env.auth-e2e.local -- node packages/optimus-cli/bin/optimus.mjs \
  api call POST /api/auth/onboarding/manual/apply --as admin \
  --body-template packages/optimus-cli/examples/google-apply.json --expect-status 201 --json

pnpm --silent optimus auth methods --realm default-client --expect-status 200 --json
```

These control-plane POSTs currently use Nest's default HTTP 201, while the response business `code` should still be 200. The agent checks that Apply reports `status=completed`, that `methods` contains `kind=google/connectionKey=google-main`, and keeps the requestId. Apply runs discovery validation; it only shows that the platform configuration is complete — the real OAuth login still requires the next step.

## 3. Google browser authorization → hand the session back to the CLI

Start the login:

```bash
pnpm --silent optimus auth begin --realm default-client --connection google-main --as google-user --expect-status 200 --json
```

The user opens the returned `authorizationUrl` in the ordinary local Chrome that is reachable over CDP and completes a real Google sign-in. Once consent finishes, the browser lands on the platform's fixed callback; the API validates state/nonce/signature and issues the platform Cookie. Never let the CLI replay the authorization code after the browser has already consumed the callback.

To give the CLI this browser's loopback CDP address, a local profile of ordinary Chrome works:

```bash
open -na 'Google Chrome' --args --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=9222 --user-data-dir="$HOME/.optimus-cli/browser"

OPTIMUS_BROWSER_CDP_URL=http://127.0.0.1:9222 \
pnpm --silent optimus session import-browser --as google-user --expect-status 200 --json
```

The CLI reads only the `clientAccessToken`/`clientRefreshToken`/`authPendingLink` cookies the current Gateway can use; it does not import Google's cookies, never prints cookie values, and verifies them against the real `/api/auth/session` before importing. Only `data.imported=true` together with `data.session.authenticated=true` means the hand-back succeeded. When verification fails, the actor's previous state is preserved. The CLI drops its own CDP connection and leaves the browser and page open.

The current Playwright/CDP hand-back targets a persistent ordinary Chrome context; the first version does not support an existing incognito context. Use the same Chrome profile for both authorization and import. The Google callback's host must be identical to the CLI Gateway origin, otherwise the host-only Cookie never enters this Gateway's identity context.

## 4. CLI verification of availability and administrator control

```bash
pnpm --silent optimus auth session --as google-user --expect-status 200 --json
pnpm --silent optimus api call GET /api/client-user/me --as google-user --expect-status 200 --json
pnpm --silent optimus auth refresh --as google-user --expect-status 200 --json
```

The agent checks that `userId` is unchanged before and after, that the session is authenticated and that no Cookie value is exposed. Then log out, sign in again with the same Google account and import once more, verifying that the same identity still resolves to the same userId.

Disable the Connection through the CLI while still logged in:

```bash
printf '%s' '{"enabled":false}' | pnpm --silent optimus api call POST \
  /api/auth/control/connections/google-main/status --as admin --body-stdin --expect-status 201 --json
pnpm --silent optimus auth methods --json
pnpm --silent optimus auth session --as google-user --json
pnpm --silent optimus api call GET /api/client-user/me --as google-user --expect-status 401 --json

printf '%s' '{"enabled":true}' | pnpm --silent optimus api call POST \
  /api/auth/control/connections/google-main/status --as admin --body-stdin --expect-status 201 --json
```

The agent checks that the public entry disappears and the old session stops working after disabling, and that the entry returns after re-enabling; re-enabling does not resurrect revoked sessions. Finally, sign in for real to confirm availability, then log out and clean up the local actor. The commands above are composable invocations, not a fixed CLI test engine or CI workflow.

When the loop is complete, the acceptance record must report each item separately: configuration applied, public entry published, real Google callback succeeded, CLI session hand-back succeeded, re-login resolved to the same userId, refresh/logout and administrator enable/disable effective. If any single item is missing, do not merge them into a claim that "Google is accepted".
