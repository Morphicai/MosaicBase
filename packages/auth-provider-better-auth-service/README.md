# Better Auth OIDC Provider

Independent Node 22 ESM supplier. Platform `ClientUser`, RCAM, Domain and business Session remain in optimus-api. This service owns its own account/credential/session and OIDC signing-key data.

## Run

Port slot: **8106/8107**. This is a provider origin, including its browser authorization/login endpoints. Deploy it behind HTTPS on an explicit provider origin; business clients continue using the platform Auth SDK.

Use the ignored `.env.local` file (see `.env.example`) and run via `mx-env run`. Local test keys may be generated automatically when the operator authorizes it; write them with permission 0600 and never print or commit them. Production keys continue to use the approved secret source. Required keys: `BETTER_AUTH_SECRET`, `BETTER_AUTH_BROKER_CLIENT_SECRET`; both must be dedicated values of at least 32 characters. Do not reuse a platform Session key.

```sh
# First build the shared database config from the workspace root.
pnpm --filter @optimus/database-config build
cd packages/auth-provider-better-auth-service
mx-env run --no-global -f .env.local -- node src/migrate.mjs
pnpm build
mx-env run --no-global -f .env.local -- node src/server.mjs
```

`BETTER_AUTH_BASE_URL` fixes the public origin. OIDC issuer is `<origin>/api/auth`, discovery is `<issuer>/.well-known/openid-configuration`, standard callback is the configured platform `/api/auth/callback`. Runtime database selection uses SQLite or MySQL; `DATABASE_*`/`SQLITE_DATABASE_PATH` are shared environment names.

Create a platform Integration of kind `better-auth` with issuer, Client ID, fixed callback and write-only Client Secret, then import and publish its hosted path. Publication does not require an administrator trial. A dedicated `BETTER_AUTH_MANAGEMENT_KEY` pairs the platform's Better Auth management panel with this service. The catalog supports 18 social methods plus email/password, username/password, email OTP, Magic Link, phone OTP and Passkey. Configure SMTP or Twilio before enabling methods that need delivery; new methods default to off. All use supplier-hosted pages and standard OIDC. Passkey requires a DNS hostname (HTTPS, or localhost in development); IP origins are rejected.

Managed settings are encrypted in `op_ba_auth_settings` and loaded on restart. Saving initializes a candidate instance, commits an optimistic revision and switches the running instance. Supplier credentials belong to this service; API responses only expose presence flags. Apple private keys generate short-lived client secrets automatically. Schema changes still run through the single TypeORM migration mechanism. The current hot switch assumes a single supplier process; distributed instance notifications are not implemented.

Exact OIDC paths prove the actual authentication method and revision from server-owned Session fields through the official claims extension. They do not grant raw Google canonical identity or cross-provider email trust. Google uses a controlled upstream fixture in automated tests; current dev email login completed real CLI/Portal/Profile/refresh/logout acceptance. Real cloud Google/GitHub/Microsoft authorization remains separate. Details: [management loop](../../docs/AUTH_BETTER_AUTH_MANAGEMENT.md).

## Model and migrations

Better Auth / OAuth Provider / JWT are pinned to 1.7.6. `src/db/schema-1.7.6.json` freezes 12 core/plugin tables with `op_ba_*` names. Username/phone fields and the Passkey table are frozen separately in `common-methods-1.7.6.json`. The sole structure mechanism is a TypeORM migration; Better Auth's built-in SQL adapter handles queries. No library CLI migrate, synchronize or Domain-scoped custom CRUD adapter runs.

A configured first-party OIDC RP is seeded via the supported database adapter. Its secret is stored through an explicit SHA-256 hash strategy, not plaintext. Dynamic client registration is closed. The supplier keeps its own account-linking policy conservative (`disableImplicitLinking`). Multiple platform Domains map independently; use separate provider instances/storage when credential-store isolation is required.

The public key endpoint never returns private key material. A successful supplier login does not itself establish a platform business Session; platform proof verification and RCAM must succeed.

## Checks

`pnpm test` starts a real service with SQLite, performs signup and standard PKCE/OIDC with non-repudiation checks, fetches UserInfo, rejects code replay and checks private table ownership. Live Google credentials and cross-provider email verification are recorded separately.

## Completed dev acceptance (2026-10-01)

The actual dev Gateway and this separately running service completed CLI configuration/import/admin trial/publication/login/refresh/logout and pause/revoke. Chrome used the real supplier page and Portal callbacks; supplier cookies stayed on the supplier origin, platform Cookies remained HttpOnly. The default Portal now exposes a hosted Better Auth entry alongside native username/password. The local Auth0 management discovery was also exercised separately; it is not an Auth0 Google login proof.

A clean Linux Node 22.22.1 / pnpm 9.15.4 build from selected source/manifest files passed frozen installation, ESM build, native SQLite, repeated TypeORM migration and actual service discovery. No environment value file or host node_modules entered its build context. Full evidence: [dev acceptance](../../docs/history/auth/records/AUTH_DEV_ACCEPTANCE_2026-10-01.md).


## Identity and account security

The deployed platform adapter enables `optimus-oidc-evidence/v1`. Current contact proof, linking eligibility and account security are signed standard OIDC extension claims; display profile is never linking proof. `/internal/auth/account-state` uses the confidential Broker client, not the management grant. Platform Sessions compare its opaque version on access/refresh, so password changes invalidate old platform Sessions. Run the latest TypeORM migration before restarting.

`/auth/account` reports user account capabilities; `/auth/account/password` requires a same-origin Cookie and recent verified authentication to establish a password and optional username. Passwordless users follow the hosted account UI and authenticate again after establishment. See the updated management document for trust policy and actual acceptance limits.
