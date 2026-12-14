# Administrator login, sessions and recovery

The Admin console signs in with a self-chosen account and password; a normal login never asks for
a CAPTCHA. After three credential failures for the same account inside a 15-minute window, the page
shows an ALTCHA proof-of-work challenge that the browser computes automatically. It can be
re-issued after a failed computation, expiry or network recovery, it supports keyboard operation,
and it never asks anyone to identify images.

The ALTCHA widget and verification library ship with the application as open-source (MIT)
dependencies: no captcha cloud service, CDN or third-party key is involved, and nothing leaves the
deployment. Proof-of-work only raises the cost of automated attempts — it does not prove a human
is present. Serve the console over HTTPS in production so browser Web Crypto works.

## Server-side rules

| Item | Current policy |
| --- | --- |
| Trigger | Three credential failures accumulated for the same normalized account within a fixed 15-minute window |
| Recovery | A successful login clears the failure count; the window also expires on its own |
| Challenge | Valid for five minutes, bound to the account, single-use; a wrong password consumes an already verified proof |
| Login rate limit | Ten per minute per account, 120 per minute per network peer |
| Challenge issuance rate limit | Ten per minute per account, 120 per minute per network peer, counted separately from login attempts |
| Cooldown | The response carries the remaining seconds of the current window; continuous requests do not extend the window, and there is no permanent account lock |
| State | Reuses `AUTH_STATE_PROVIDER` — database by default, Redis optional. If the store fails, login is refused; there is no in-memory fallback |
| Key material | Derived from the administrator `JWT_SECRET` per purpose, so no new deployment variable is introduced; replicas share the key and the authentication state |

The network peer comes from Core's socket — anonymous `X-Forwarded-For` is never trusted.
Requests that arrive through the Admin BFF or a reverse proxy share that peer's quota, and the
platform does not currently claim to distinguish the final visitor's IP. A public deployment may
add real-source rate limiting at a trusted ingress, and multiple instances must share the
configured state backend.

Development, test and production all enforce the same protection: there is no fixed captcha and no
test bypass. The customer-facing Auth SDK/Broker and provider login flows are independent and do
not use this administrator challenge.

## Browser and API

The browser goes through the Admin's same-origin BFF: `POST /api/session` sends
`{account, password, altcha?}`; when a challenge is required, `POST /api/login/challenge` with
`{account}` returns the ALTCHA challenge. Write requests require the `Origin` header to match the
console's public origin exactly. A successful login returns only
`{ok: true, state: "ready" | "recovery"}`; the JWT is stored in an HttpOnly cookie and never
appears in page JSON or browser persistence.

Core exposes the matching `POST /api/login` and `POST /api/login/challenge` with the
`{code, msg, data}` envelope: `200002` for bad credentials, `200005` when a proof is required or
rejected, `200006` when rate-limited. Security feedback is limited to
`data.protection = {challengeRequired, retryAfterSeconds}`. The Admin maps these to HTTP 400
(`invalidLogin` / `challengeRequired`) or HTTP 429 (`loginRateLimited`) with a `Retry-After` header.

Submit the Base64 `altcha` payload produced by the official widget. The server verifies the
signature, parameters, account, expiry and atomic single consumption — a client-side `verified`
flag never substitutes for verification. Switching accounts, a consumed proof or an expired proof
requires a new challenge. Passwords keep their leading and trailing spaces; they are not trimmed.

The CLI `auth admin-login` performs the real computation for you — see the
[CLI README](../packages/cli/README.md). Image endpoints and the `captchaId`/`verifyCode`
fields are gone from the codebase.

## Sessions and logout

Every login creates a random, independent session id, and authentication state reuses
`AUTH_STATE_PROVIDER` (database by default, Redis optional). Two logins by the same account in the
same second are still two sessions. A JWT must pass signature, account credential version and the
persisted session check; if the state store is unavailable the API returns `503` rather than
degrading to signature-only validation.

Both the access token (`JWT_EXPIRES_IN`) and the absolute session lifetime
(`JWT_REFRESH_EXPIRES_IN`) default to seven days. The access token is bounded by the absolute
deadline, and the Admin browser cookie follows the access token's expiry. This gives new password
and SSO logins up to seven days from sign-in with the default settings. Sessions issued before a
configuration change keep their original deadline. Recovery sessions remain limited to 15 minutes
or the remaining lifetime of the recovery credential, whichever is shorter.

A valid access token can be renewed from the personal page. Renewal keeps the same session id and
absolute deadline. Administrators sign in again once the token expires. The customer-facing
Realm/Auth SDK has its own lifetime settings and refresh protocol.

| Action | Admin same-origin BFF | Core |
| --- | --- | --- |
| Security status (`purpose`, `expiresAt`) | `GET /api/session` | `GET /api/auth/admin/session` |
| Renew the current session | `POST /api/session/refresh` with an empty object | `POST /api/update/token` |
| Sign out of the current session | `DELETE /api/session` | `POST /api/auth/admin/logout` |
| Sign out everywhere | `POST /api/session/logout-all` with an empty object | `POST /api/auth/admin/logout-all` |
| First recovery password change | `POST /api/session/recovery` with `{newPassword}` | `POST /api/auth/admin/recovery` |

Signing out of the current session deletes that session id: the existing refresh identity and the
embed identities delegated from it become invalid, while other devices stay signed in. Signing out
everywhere advances the account's credential version, invalidating every existing admin session and
delegated identity. Core's HTTP, Passport, introspection and WebSocket paths all re-check the
session on subsequent protected operations; sub-application introspection caches honour their own
SDK TTL, so no application is promised a zero-latency UI refresh.

If Core is unreachable at logout, the BFF may clear the local cookie but returns
`revocationUnconfirmed` with `localSignedOut: true` and the UI reports that server-side revocation
is unconfirmed — never treat that as "signed out on all devices". An already-invalid identity can
still finish the local sign-out idempotently, and when the signature is valid but the access token
has expired while the session id is still alive, the current logout endpoint still revokes that id.

## Invitation-based account onboarding

A super administrator invites an operator by email from the user management page, without needing
to know the person's identifier in an enterprise identity source first. The invitee follows the
mail link, confirms a verification code for the invited address, then activates in one of two ways:
when an enterprise source is designated, an SSO first login completes activation and pins that
identity's issuer/subject to the account (later sign-ins accept only the pinned identity, so later
email changes do not matter); when no source is designated or the method is unavailable, setting a
local password completes it.

The invitation token is single-use, valid for seven days by default (`ADMIN_INVITATION_TTL_HOURS`
overrides it and is capped at 30 days), and only its hash is stored. Resending rotates the token so
the previous link dies immediately, and revocation takes effect at once. SSO activation requires the
IdP's asserted verified email to equal the invited address exactly, with the proof source listed in
the identity domain's trusted-source allowlist; a mismatch is rejected and audited, with no
automatic downgrade or account merge. Invitation mail uses the existing SMTP channel
(`AUTH_EMAIL_SMTP_*`); when it is not configured, creating an invitation fails with an explicit
error. A new account receives no business roles — a super administrator assigns them afterwards.

### Enterprise source: Feishu (self-built app)

Configure an enterprise self-built app. The App Secret is written only through the admin key form
(the platform stores it without reading it back), and no secret value appears in documents or logs.

1. Create a self-built app on the Feishu open platform and collect the App ID and App Secret.
2. Grant the app `contact:user.base:readonly` and `contact:user.email:readonly`, then **publish an
   app version** — permission changes take effect only after publishing.
3. Add the platform callback `<Core public origin>/api/auth/callback` to the redirect URL allowlist
   (the path is fixed; development allows `localhost`; a wrong path only surfaces as a generic 503
   at login time).
4. The invitee must be a member of that tenant whose **directory profile email** equals the invited
   address. Feishu does not expose the login-method email from "Account and security" to any API;
   the app reads the directory email the administrator maintains (`email`, falling back to
   `enterprise_email`). An empty profile email makes SSO activation fail as "not bound".
5. Create the Connection in the admin (driver `feishu-web`): App ID and callback go into the public
   configuration, the subject field is `union_id` (the default, stable across apps), and the App
   Secret is a write-only credential. Publish it to the admin completion lane and register
   `feishu-tenant-email` explicitly in the identity domain's trusted-source allowlist — trusting it
   is an explicit decision, never a default. Invitations can then be sent by email.

After pinning, sign-in accepts only `(connection, issuer, union_id)`, so later email changes do not
affect login.

For joint debugging, Core's log records only whether Feishu userinfo fields are present (never their
values): `email=false` first means either the permission is not granted or no version was
published, or the member profile simply has no email. A local mail sandbox without TLS (Mailpit and
similar) needs an explicit `AUTH_EMAIL_SMTP_REQUIRE_TLS=false`; never set that variable in
production.

### Enterprise source: Slack (standard OIDC)

Slack uses the generic OIDC driver (`generic-oidc`) — no dedicated driver is required. The Client
Secret is written only through the admin key form.

1. Create an app at `https://api.slack.com/apps` (you can paste a manifest whose
   `oauth_config.scopes.user` are `openid`, `profile` and `email`, and whose `redirect_urls` is
   `<Core public origin>/api/auth/callback`), then install it to the target workspace.
2. **The redirect URL must be HTTPS** — Slack rejects `http://localhost`. For local integration use
   a TLS-terminating proxy on your own machine (for example a local CA plus a forwarded port), and
   in production use Core's public HTTPS origin.
3. Create the Connection in the admin (driver `generic-oidc`) with `issuer=https://slack.com`; the
   Client ID and callback go into the public configuration, the Client Secret is a write-only
   credential. Publish it to the admin completion lane.
4. Register `oidc-verified-email` in the identity domain's `linkPolicy.trustedEmailSources`: Slack
   issues `email_verified: true` explicitly in the `id_token`, so the trust anchor is the IdP's own
   email verification. **An admin-domain lane must not declare `loginDomains`** — login-domain
   routing applies to the customer-facing side only, and `oidc-domain-email` does not apply to
   admin-domain invitation pinning.
5. The invited address must equal the invitee's Slack profile email; a mismatch is rejected as
   unbound (403 plus a digest-only audit record) without disclosing either address.

After pinning, sign-in accepts only `(connection, issuer, sub)`, where `sub` is the Slack user id.

## Temporary passwords and password change

An authorized administrator resetting someone else's account receives a random temporary password
and the response `{temporaryPassword, expiresAt, requiresPasswordChange: true}`, valid for 60
minutes by default. Self-reset, disabled accounts and cross-privilege resets of a super
administrator are refused. The page shows the value once and never writes the plaintext to logs or
browser persistence. The controlled recovery command for a local SQLite instance uses the same
state and deadline — see the [CLI README](../packages/cli/README.md) (local administrator
recovery).

Signing in with a temporary password creates only a restricted session of at most 15 minutes and
never longer than the password's deadline, after which the console routes to `/recover`. That
identity can only read the recovery status, set a new password or sign out: it cannot read the
workspace, renew a normal identity, obtain an embed delegation or reach the upload WebSocket. When
the BFF rejects a business call it keeps the recovery cookie so the password change is not
interrupted.

A new password needs at least 8 characters and at most 72 UTF-8 bytes and must differ from the
temporary password. The first successful change consumes the recovery eligibility through a
conditional update, clears the deadline and advances the credential version, so of concurrent
requests only one succeeds. The temporary password can re-enter the recovery flow until the change
succeeds. If the password changed but the new session could not be established, the API explicitly
asks for a fresh sign-in with the new password instead of rolling back or falsely reporting that
the password was unchanged.

## Isolation acceptance

```sh
pnpm --filter @mosaic-base/core build
node --test packages/core/scripts/login-protection.test.mjs
pnpm --filter @mosaic-base/admin test
pnpm --filter @mosaic-base/admin test:setup
```

The state tests run against a temporary SQLite database with real cryptography. The setup
acceptance run starts a production Core in a temporary data directory, builds and runs the Admin in
a temporary application directory without private env files, creates a random temporary password on
its own, and verifies real browser computation, restart, sessions and bilingual screenshots — it
never connects to an existing experience database and never requires a human to solve an image.
