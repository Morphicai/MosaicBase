# Admin SSO

Besides account and password, the Admin console can sign in through enterprise identity sources
such as Feishu or any standard OIDC provider (a self-hosted Keycloak, for example). The platform
acts as an **RP (relying party) only** — it never exposes itself as an IdP.

## One chain, data-expressed isolation

Administrative sign-in shares the **same unified auth chain** as client sign-in
(`begin → callback → complete → exit`): one protocol stack, one transaction store, one key store.
Every difference is expressed in data:

- **Applications are data rows.** `op_auth_application` seeds `client-app` and `admin-app`; each
  row's `sessionIssuerRef` / `completionPolicyRef` decides the exit shape (client session versus
  one-time admin ticket). There is no code branch on an application key.
- **A Realm carries a scalar `applicationKey`.** A Realm is an application's entry point: it is
  assigned to an application at creation (default `client-app`) and the value cannot change later.
- **Methods carry no application scalar.** A Connection reaches an application only through a
  publication record (`op_auth_realm_connection` = method × application-entry Realm). One method
  may be published by several applications' Realms, and the chain's ownership gate checks
  `transaction applicationKey ∈ the method's published application set` *and*
  `realm.applicationKey === transaction applicationKey`, fail-closed.

Only `redirect`-mode methods are offered as SSO buttons on the admin login page; form and
custom-ui methods never appear there.

## Sign-in flow

1. The login page's SSR reads the admin public configuration
   (`GET /api/auth/admin/public-config`, anonymous): only methods published to a Realm of an
   `admin-prebind`-lane application, `redirect` mode only. With no such method — or when Core is
   unreachable — the page falls back to password sign-in.
   The request carries the Admin interface `locale`. Core resolves each published button name
   for that locale and returns `nameLocale` when it knows the displayed text's language.
2. The user clicks an SSO button → the Admin BFF `POST /api/auth/admin/sso/begin` (same-origin
   check, field allowlist) → the BFF proxies to the unified chain
   `POST /api/auth/realms/:realmKey/begin` with `{ connectionKey, applicationKey: "admin-app" }`.
   Core rate-limits by peer address. The BFF returns only `authorizationUrl`; the transaction id
   and expiry never leave the BFF.
3. The identity source redirects to the Core callback, which completes the transaction (atomic
   consumption → freshness → source availability → gate 3 application ownership → dual
   fingerprint baseline comparison → driver protocol verification). The transaction's application
   is `admin-app`, so completion dispatches through its `completionPolicyRef = admin-prebind`
   lane:
   - A pre-bound identity (`issuer + subject`) is found → a one-time ticket is minted and the
     browser is sent to `completionRedirectUri?admin_sso_ticket=…`.
   - No match and the Realm has first-login linking enabled → `…?admin_sso_link=…` (a link
     token).
   - No match with linking disabled, or the source/account is disabled → rejected.
     **Administrator accounts are never auto-registered.**
4. The Admin `/sso/callback` route exchanges the ticket with Core
   `POST /api/auth/admin/sso/exchange` (60-second, single-use; the exchange stays behind the BFF
   boundary). After the administrator identity is verified an HttpOnly session cookie is written
   and the response is a 303 to the workspace. Any failure returns to `/login` with
   `?sso=failed`, `?sso=expired` or `?sso=invalid`.
5. A link token lands on `/sso/link`. It requires an existing password sign-in; on confirmation
   the BFF `POST /api/sso/link/complete` calls Core `POST /api/auth/admin/sso/link/complete`
   (the token is 10-minute, single-use). Without a password session the UI asks the user to sign
   in first and restart SSO, which mints a fresh token.

### Pre-bound administrator identities

Under **Users → SSO identities** a super administrator registers `issuer + subject` for an
account (`POST /api/auth/control/admin-identities`, body `{ userId, connectionKey, issuer,
subject }`). The first SSO sign-in that hits the pair binds it (`pending → linked`); a `revoked`
row no longer participates. The precondition for a pre-bind is that the method is published to
the `admin-app` application — judged from publication records, including bindings that are
currently disabled — not from any scalar on the method row. Revoke with
`POST /api/auth/control/admin-identities/:adminIdentityId/revoke`.

## Admin-domain configuration

Entry point: `/auth-providers` → the **Applications** tab (super administrators only). The tab
holds the admin Realm selector, the **Admin sign-in methods** card, and the publication controls.
Configuring admin SSO means deriving a method from any ready source (every OIDC-class provider is
selectable — there is no allowlist) and publishing it to a Realm owned by `admin-app`:

| Object | Operations | Notes |
| --- | --- | --- |
| Admin Realm | Create, set return URL | The Realm belongs to the `admin-app` application; `publicConfig.completionRedirectUri` must point at the Admin service's `/sso/callback` |
| Login method | Create/derive, enable/disable, check | Consumption policy (`loginDomains` / `ssoEnforced`) lives only on the method; secrets go to `runtimeSecret` and never into `publicConfig`; the existing onboarding check pipeline applies. One source can yield separate client and admin methods — credentials fall back to the shared source row and policies never bleed into each other |
| Publication | Publish settings, unpublish | The publication record is method × admin Realm. The admin domain has no "default method" concept — ordering is by `displayOrder`. Enable/disable and unpublish keep the standard session disposition (pause new sign-ins / revoke existing sessions) and the 409 revision-conflict semantics |

Configuration contract (keys only — real credentials are written through the console and stored
encrypted by Core; they never enter the repository or an example):

- Realm `applicationKey`: `"admin-app"`.
- Realm `publicConfig.completionRedirectUri`: the admin return URL, pointing at the Admin
  service's `/sso/callback` (relative paths must be safe relative paths; absolute addresses must
  be HTTPS, except in local development).
- Realm `publicConfig.firstLoginLink.enabled`: first-login linking switch, default off; any
  malformed shape counts as off.
- Method `runtimeSecret`: the provider's secret fields (Feishu `app_id` / `app_secret`, standard
  OIDC `clientSecret`, … as defined by the catalog).

## Boundary with client sign-in

Same protocol runtime, same transactions, same key store; every isolation point is data and entry
points:

- **Gate 3 is fail-closed**: a method that does not belong to this application's transaction
  cannot complete authentication for it (publication-set membership plus the realm-drift check).
- **The completion exit follows the application row's policy lane**: an `admin-app` transaction can
  only enter `admin-prebind` and exit as a one-time ticket, a client transaction can only enter
  `client-jit` and exit as a client session. Lanes are resolved through a registry, and an unknown
  reference fails closed to client semantics.
- **Sessions are issued by their own session issuer** (source information for an SSO session stays
  in the server-side session record and never enters the JWT).
- Client authentication is unaffected by admin-domain configuration. Admin login buttons, tickets
  and link tokens are all single-use and short-lived, and rate limiting is per peer address.

See [Tenant SSO domain routing](AUTH_TENANT_SSO.md) for the client-side enterprise flow and
[Realm and Domain examples](AUTH_REALM_DOMAIN_EXAMPLES.md) for the publication steps.
