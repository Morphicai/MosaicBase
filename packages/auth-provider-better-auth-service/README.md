# Better Auth OIDC Provider

Independent Node 22 ESM supplier. Platform `ClientUser`, RCAM, Domain and business Session remain in optimus-api. This service owns its own account/credential/session and OIDC signing-key data.

## Run

Port slot: **8106/8107**. This is a provider origin, including its browser authorization/login endpoints. Deploy it behind HTTPS on an explicit provider origin; business clients continue using the platform Auth SDK.

Configure local values through `mx-env edit` and run via `mx-env run`. Required keys: `BETTER_AUTH_SECRET`, `BETTER_AUTH_BROKER_CLIENT_SECRET`; both must be dedicated values of at least 32 characters. Do not reuse a platform Session key.

```sh
mx-env run --profile auth-provider -- pnpm --filter @optimus/auth-provider-better-auth-service migration:run
mx-env run --profile auth-provider -- pnpm --filter @optimus/auth-provider-better-auth-service dev
```

`BETTER_AUTH_BASE_URL` fixes the public origin. OIDC issuer is `<origin>/api/auth`, discovery is `<issuer>/.well-known/openid-configuration`, standard callback is the configured platform `/api/auth/callback`. Runtime database selection uses SQLite or MySQL; `DATABASE_*`/`SQLITE_DATABASE_PATH` are shared environment names.

Create a platform Integration of kind `better-auth` with issuer, Client ID, fixed callback and write-only Client Secret, import its hosted path, then run an administrator trial and publish it to the selected Realm. This first route is **supplier hosted login**, not an asserted Google method. Google and exact upstream identity evidence require separate acceptance.

## Model and migrations

Better Auth / OAuth Provider / JWT are pinned to 1.7.6. `src/db/schema-1.7.6.json` freezes 12 core/plugin tables with `op_ba_*` names. The sole structure mechanism is a TypeORM migration; Better Auth's built-in SQL adapter handles queries. No library CLI migrate, synchronize or Domain-scoped custom CRUD adapter runs.

A configured first-party OIDC RP is seeded via the supported database adapter. Its secret is stored through an explicit SHA-256 hash strategy, not plaintext. Dynamic client registration is closed. The supplier keeps its own account-linking policy conservative (`disableImplicitLinking`). Multiple platform Domains map independently; use separate provider instances/storage when credential-store isolation is required.

The public key endpoint never returns private key material. A successful supplier login does not itself establish a platform business Session; platform proof verification and RCAM must succeed.

## Checks

`pnpm test` starts a real service with SQLite, performs signup and standard PKCE/OIDC with non-repudiation checks, fetches UserInfo, rejects code replay and checks private table ownership. Live Google credentials and cross-provider email verification are recorded separately.
