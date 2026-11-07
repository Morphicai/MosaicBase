# Better Auth configuration and the default provider loop

## What Better Auth is here

Better Auth runs as a **separate, optional provider service** (port slot **8106/8107**,
package `@mosaic-base/auth-provider-better-auth-service`). The platform keeps business users,
RCAM, Realms and the business session; Better Auth keeps its own hosted login pages, provider
accounts and settings. Built-in account/password login remains the default and does not depend on
this service. Mosaic's console manages its login settings through plugin-declared fields and a
versioned settings protocol — no vendor cloud dashboard and no third-party studio.

The catalog exposes **24 methods**: email/password, username/password, email OTP, magic link,
phone OTP, passkey, and 18 social providers. `packages/auth-provider-better-auth-service/src/method-catalog.mjs`
is the single source of metadata, fields and defaults. The adapter declares a fixed
`better-auth-oidc / redirect` execution scope and consumes the dynamic catalog, so no brand list
has to be synchronised. Console forms consume the plugin's field descriptions. Every newly added
method is a `redirect` and its interaction is hosted by the provider's own page; the existing
Supabase form and the native username path keep their own modes.

A saved configuration means the running instance has loaded those settings. It does **not** mean
third-party application credentials or real user authorization have been accepted, and publishing
from the console needs no trial sign-in. Real cloud authorization for Google, GitHub or Microsoft,
and real message delivery, are separate acceptance work — see the
[acceptance guide (Chinese)](AUTH_ACCEPTANCE.md).

## Responsibilities and console surfaces

| Module | Owns |
| --- | --- |
| Better Auth microservice | Encrypted login settings, instance activation, provider accounts/sessions, hosted pages, OIDC signing |
| Better Auth adapter | Connection and management forms, fixed-source management requests, the current runtime method catalog, method presentation metadata |
| Platform control plane | Administrator permissions, source/path/project publication, local switches, default selection and audit |
| OIDC driver / RCAM | Standard Code/PKCE/nonce/JWKS, this method's and revision's verification, platform UUID and business cookie |
| SDK / UI | Reads the descriptions and selects by exact `connectionKey`; without one it follows the Realm's default path |

Console surfaces, all under `/auth-providers`:

- **Sources** tab — connect and configure the Broker connection, and open **Provider settings**
  to choose login methods or the mail/SMS channel. Selects are standard dropdowns with keyboard
  navigation; field, help and method labels follow the interface language while source and button
  business names keep their original value. On a save conflict the current settings are re-read
  before submitting.
- The third-party OAuth callback is derived from the provider's origin, can be viewed and copied,
  and opens the configuration documentation in a separate window. This callback is **not** the
  platform Broker callback.
- **Project login** tab — publish, order and set the application return URL after the check has
  run and methods have been imported.

## Management APIs and data

Platform administrator endpoints:

| Endpoint | Purpose |
| --- | --- |
| `GET /api/auth/onboarding/integrations/:key/settings` | Calls the deployed adapter to read a safe settings summary |
| `POST /api/auth/onboarding/integrations/:key/settings` | `operationKey=configure`, `input={key,values}`, `expectedRevision` — updates a fixed source |
| `POST /api/auth/onboarding/default-better-auth` | Pairs explicit server-side deployment values; `makeDefault=true` is required to select the default explicitly |

Microservice endpoints:

| Endpoint | Purpose |
| --- | --- |
| `GET /auth/methods` | Safe method descriptions and version of the running instance; contains no secrets |
| `GET /internal/auth/settings` | Authorised with the dedicated management credential; returns a safe summary and field descriptions |
| `POST /internal/auth/settings` | Validates input and the expected version, persists encrypted, swaps the instance |
| `/api/auth/*` | Better Auth's standard authentication and OIDC endpoints |
| `/login`, `/continue` | Hosted sign-in and the standard authorization continuation page |

The management key and the Broker Client Secret are separate. Agents and processes receive
deployment values through `mx-env`; the browser can only write them and reads back a `Configured`
flag, and a blank field on update preserves the existing value. Platform management calls go to
fixed paths on the fixed issuer origin — no client-chosen management URL. Logs never record the
input, and raw provider errors are never echoed back.

**Data.** `op_ba_auth_settings` stores a singleton version plus AES-GCM ciphertext, with a
purpose-isolated encryption key derived from the provider's `BETTER_AUTH_SECRET`. Each method has
its own revision, and a save conflict returns 409. The candidate instance is activated only after
its initialisation and database version commit succeed; on failure the previous instance stays,
and a restart reads the saved settings.

`op_ba_user` adds username and verified-phone columns, `op_ba_passkey` stores passkeys, and
`common-methods-1.7.6.json` freezes the shape of the added plugin structure. `op_ba_session`
carries server-owned `authMethod` / `authMethodRevision` fields — clients cannot write them and
they are not returned in user responses. One TypeORM migration manages the schema for SQLite and
MySQL; **SQLite is the configuration actually exercised here — MySQL is not claimed as verified**.
There is no runtime compatibility branch backfilling old identity data.

**Deployment constraints.** The runtime instance swap supports a single provider process;
multi-instance deployments have no synchronisation notification. `BETTER_AUTH_SECRET` is also the
root of the settings encryption key, so rotating it requires a planned decrypt/re-encrypt step —
changing the environment variable and restarting is not enough.

## Method proof and sessions

```mermaid
sequenceDiagram
    participant Admin as Mosaic console
    participant Adapter as Better Auth adapter
    participant Service as Better Auth service
    participant SDK as Auth SDK / UI
    participant Core as OIDC driver / RCAM
    Admin->>Adapter: Save method, config and expected revision
    Adapter->>Service: Management authorization + fixed settings request
    Service->>Service: Encrypt, persist, swap candidate instance
    Service-->>Adapter: Safe summary / currently ready methods
    Adapter-->>Admin: Method ready to import and publish
    SDK->>Core: begin(connectionKey)
    Core->>Service: Code/PKCE/nonce + exact method + prompt=login
    Service->>Service: Real authentication this time; records session method/revision
    Service-->>Core: Standard authorization code → signed ID token
    Core->>Core: Verify standard claims, this method and the current revision
    Core-->>SDK: RCAM ownership + platform cookie session
```

`optimus_method` is a hosted-page selection hint and proves nothing about the method that
actually ran. After the real email or social callback creates the provider session, a server-side
hook records the method and its revision, and the official OAuth Provider claims extension reads
that record by `sessionId` and signs the namespaced claims (`https://optimus.local/auth/method`,
`https://optimus.local/auth/method-revision`).

The platform driver reuses standard OIDC and verifies signature, issuer, audience, nonce and
expiry before checking the method claim, the transaction revision and the current runtime catalog.
A previously linked Google account, a browser success notification or an `authMethod` in the
request never substitute for that proof. Choosing Google and then signing in with an email, or
changing configuration mid-authentication, both refuse to issue a platform session.

**Hosted continuation behaviour.** With the pinned library version, a provider callback that
returns to the provider page instead of completing the Broker authorization automatically is
continued by the service's `/continue` page: it POSTs the already signed query to the official
`/api/auth/oauth2/consent` endpoint, the library verifies the query signature, the provider
session and recency, and the platform still consumes only a standard authorization code with
PKCE. This is not an identity-ticket protocol, and it is not a claim that the upstream library has
a confirmed defect.

Method proof never grants the raw Google canonical identity or a trusted email. The platform
reuses a platform UUID through the provider-account anchor keyed by Integration + Domain +
provider subject; email display attributes never merge accounts, and the provider's implicit
email association stays off.

Disabling a method stops new authentication through it. Ending existing platform sessions remains
the platform's pause/revoke policy — a provider switch is not a session revocation. The hosted
entry also requires `prompt=login`, so a disabled method cannot still create a new platform login
through a stale provider SSO cookie; existing platform sessions are never reported as revoked by
this setting.

## Default provider deployment contract

Deployment values:

- `AUTH_DEFAULT_BETTER_AUTH_URL`
- `AUTH_DEFAULT_BETTER_AUTH_CLIENT_ID`
- `AUTH_DEFAULT_BETTER_AUTH_CLIENT_SECRET`
- `AUTH_DEFAULT_BETTER_AUTH_MANAGEMENT_KEY`

`AUTH_DEFAULT_BETTER_AUTH_SOURCE_KEY` can pin an existing source to reuse (a fresh install
defaults to `better-auth-default`), and production must also set `AUTH_PUBLIC_ORIGIN` — the
platform derives `/api/auth/callback` from it.

Initialisation is idempotent: it creates and pairs the source, runs the check, imports the
methods and publishes the hosted entry. Without deployment configuration no source is created; an
unreachable or administrator-paused service is not published; an administrator's existing default
path is never overwritten (that needs an explicit `makeDefault`), and an old source is reused only
through an explicitly configured `sourceKey` — never by similar name or URL.

The public API exposes `defaultConnectionKey` and includes it in the configuration version. When
the SDK has no explicit method it prefers the published default; an explicit `connectionKey` must
match exactly, and when filtering by `kind`/`mode` the default must be inside that candidate set,
otherwise candidate order applies. Default selection and button ordering are independent settings.

The local `.env.better-auth-managed.local` file is an ignored, server-side pairing file that
`pnpm dev:auth` loads automatically. It is never printed, committed or copied to the browser.

## Method catalog and prerequisites

| Category | Methods | Prerequisites |
| --- | --- | --- |
| Password | Email and password, username and password | Enabled and disabled separately, each with its own registration control. Username registration also collects an email; username sign-in does not require email sign-in to be enabled |
| Email | Email verification code, magic link | Configure and enable SMTP first; email verification and password recovery are switches on the email/password settings |
| Phone | Phone verification code | Configure Twilio Account SID, Auth Token and sending number; input in E.164 format |
| Passkey | Passkey | An HTTPS domain or local `localhost`; sign in with another method first, then register on `/account` |
| Social | Google, GitHub, Microsoft, Apple, Facebook, Discord, GitLab, LinkedIn, X, WeChat, Slack, TikTok, LINE, Twitch, Spotify, Reddit, Notion, Zoom | Each one's own OAuth application plus the callback configuration the vendor requires |

New methods are disabled by default. The configuration catalog exists for administrators; the
public `GET /auth/methods` returns only enabled methods whose dependencies are satisfied. The
same `slug` can back different `methodKey`s — `email`, `email-otp` and `magic-link` share the
email icon identity while their Connection and exact selection stay independent.

SMTP uses TLS and Twilio sends through its fixed official HTTPS API. Channel settings and
third-party secrets are stored encrypted, and reads return only a `Configured` flag. Disabling a
channel removes its dependent methods from the public catalog; changing a channel increments the
dependent method revisions so unfinished old transactions restart. Email/password still works when
only the recovery channel is off; methods that require a verified email need the mail channel.

Apple's client secret is a server-signed JWT valid for 24 hours and refreshed on traffic well
before expiry — administrators never paste a JWT. TikTok's `clientKey` is mapped onto the library's
actual parameter name. WeChat covers the official website application redirect only — no
mini-program, native app or self-built QR protocol.

## Hosted interaction

`/login` offers method selection and clears the previous form when switching; sending, verifying,
registering and error messages are the provider page's responsibility. `/account` lets the current
provider account set a username, register or delete a passkey and end the provider session.
`/recover`, `/reset-password` and `/verify-email` cover the email lifecycle. Browser scripts use
the official Passkey client plugin, bundled at build time as a local asset — no CDN dependency.

The email OTP send endpoint follows Better Auth's unified acceptance response: even when the
account is unavailable or the email fails, HTTP 200 only means the request was accepted — not
delivered and not signed in. Delivery failures are written to a masked server-side error and the
UI shows "request submitted". Only a correct, unexpired code or link creates a session.

The actual authentication endpoint determines the session's method: email/username password, email
OTP, phone OTP, magic link, passkey verification and social callbacks each map to their own key.
Provider-page hints and client fields cannot decide that. The standard callback and RCAM still
own the final business session.

## Account security and lifecycle

### Evidence boundary

The driver exposes `identityEvidenceSources(connection)` and
`validateIdentityEvidence(connection, transaction, identity)`. The platform verifies the
Connection, issuer, subject, current authentication time and the declared admitted source, then
calls the adapter to check it. Runtime behaviour never branches on a brand such as Google or
Supabase to decide contact-evidence admission or whether a method is executable. Raw identity
anchors only get structural checks; trust in a specific issuer/proof belongs to the audited
driver, and a driver that ships no verification capability may not add evidence.

The deployed adapter declares `optimus-oidc-evidence/v1` with `better-auth-email` and
`better-auth-phone`. That declaration is injected server-side into the Source and is never
accepted from the browser or from a catalog's self-declaration. OIDC keeps standard
Code/PKCE/nonce/JWKS, and the namespaced claims add this contact proof, the security version and
the auto-link eligibility.

Email OTP, magic link and SMS OTP emit evidence only from a completed authentication endpoint.
Social methods extract it from the current official `validateUserInfo` result: Google requires
Gmail/Workspace domain authority; GitHub, Apple, Discord and LinkedIn reuse reviewed current
verification signals. Results that are not trustworthy enough — Microsoft, Facebook and similar —
stay ordinary profile data and never silently grant email ownership. Historical `emailVerified`
flags and request parameters cannot replace this round's proof. Vendors differ internally, so no
per-brand onboarding flow is added for Google or GitHub.

The console's **Advanced** tab lists evidence sources from the deployed adapter catalog; they take
effect only after an administrator selects them explicitly in the Domain's trusted and auto-link
source lists. Trust is never widened by default, and a phone conflict still requires the old
account to prove itself so a recycled number cannot take over silently.

Auto-link eligibility lives in an identity's internal snapshot — ordinary display fields do not
participate. Accounts with a local or provider password, or with unproven paths, require an
explicit bind, and a target that uses account-security state must additionally have the same
version at link time and be confirmed safe to link. Two independent issuer/adapter pure-OTP
email flows have reused the same `userId` in a real HTTP/SQLite integration; a password account
authenticating from another source goes to evidence upgrade and never creates a duplicate user.

### Account-security version and platform session

A general driver may expose `supportsAccountSecurity` and `readAccountSecurityState`. Sources
that have the capability are checked at authentication completion and at session issuance; the
session stores `subject` + version, and access, refresh and pending-link confirmation all
re-check it. A version mismatch refuses access and refresh, and re-authentication still resolves
to the original UUID. Old sessions that lack the required security state are incompatible —
nothing is backfilled.

Better Auth's account state is read from the fixed `/internal/auth/account-state`, authorised with
the existing confidential Broker Client ID/Secret and independent of management authorization.
The response carries only `subject`, an opaque version and link eligibility. The version is a
purpose-isolated HMAC bound to the account, a security epoch and the current password credential:
creating, changing or resetting a password changes it immediately, and advancing the epoch before
deleting a password credential prevents an old passwordless version from being restored. There is
no async-webhook gap.

State reads use a fixed origin, a short timeout, no redirects and a size limit. When the upstream
is unavailable the authentication check is refused with the infrastructure error semantics kept
intact — a transient outage is never dressed up as a logout or a permanent revocation. Real-time
reads add one provider dependency; that is the price of the current immediate security guarantee.
The platform pause policy still retains existing sessions, and platform revocation still checks
the local version and state first.

### Passwordless users

The provider's `/auth/account` reports, according to real account capability, whether a password
exists and whether there is recent proof — a passwordless account is never shown a fake "set
username" entry. A user with current email/phone control from the last five minutes, or a trusted
social proof, can establish a password and an optional username through `/auth/account/password`.
The server verifies cookie, origin, freshness, account state and the provider's format, and the
user then signs out and back in. Ordinary profile data, historical flags, an expired session or a
wrong origin cannot perform this operation.

Behavioural coverage spans email OTP → setting username/password → signing back into the same
account, plus wrong origin, expired authentication and the confidentiality of the state-read
permission.

### Transaction consistency

The session hook uses `getCurrentAdapter` to obtain the current transaction context, so session
creation never waits on the same transaction through a different connection. A newly added
authentication method has to be verified for registration *and* session issuance — not just for
its OTP.
