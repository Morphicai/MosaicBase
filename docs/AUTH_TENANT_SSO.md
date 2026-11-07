# Tenant SSO domain routing

Enterprise customers (tenants) let their own employees sign in to a hosted site with the company
identity source: company A connects its Entra ID, company B its Keycloak. The protocol layer
reuses the single `generic-oidc` driver — Entra ID, Okta, Google Workspace, Keycloak, Authentik
and Zitadel all speak standard OIDC, so no per-vendor adapter is needed. This capability adds the
B2B experience and controls on top: email-domain routing (identifier-first) and tenant-level
enforced SSO. SAML 2.0 and SCIM are explicitly deferred future work.

## Sign-in flow (identifier-first)

1. The login panel asks for an email first — the `identifierFirst` step of auth-ui's `AuthPanel`,
   enabled on the reference site's sign-in page — and calls the anonymous, peer-address
   rate-limited Core endpoint `POST /api/auth/discover`.
2. Core matches the email's domain **exactly** against the `loginDomains` declared by Connections
   that are enabled, not archived, and published to an enabled Realm of the `client-app`
   application:
   - Match and the Connection has `ssoEnforced` → the panel jumps straight to that IdP's
     authorization URL; no local credential form is shown.
   - Match without enforcement → the IdP appears as the primary button and local methods stay
     available.
   - No match, invalid input, or the catalog is temporarily unavailable → the generic default
     answer, and the panel shows the existing methods for that entry.
3. The discovery answer depends only on domain configuration and never reveals whether an account
   exists under that domain. The request body accepts `{ identifier }` and nothing else — no
   routing parameter can be supplied by the client.
4. After the IdP callback the unified auth chain finishes the sign-in. When the Connection
   declares login domains, an email assertion from that IdP whose domain matches the declaration
   is admitted as verified email proof (evidence source `oidc-domain-email`), so the first
   sign-in completes the corporate email binding (JIT).

## Enforced SSO

A domain can be marked `ssoEnforced` — a Connection-level switch that applies to all of its login
domains. For an account on an enforced domain:

- Sessions may only be established through the Connection that declares that domain. Any other
  path — local password, social, OTP, binding — is rejected by the unified chain before a session
  is issued, with the stable business error `ssoRequired` (HTTP 403, response body
  `code: "ssoRequired"`, registered number `200007`). No session is created, no cookie is written,
  no binding completes.
- The decision is made server-side straight from the database; the discovery cache is never
  consulted, so no client-submitted routing conclusion can be forged. Enforcement also takes
  precedence over account linking: even when the auto-link policy would allow it, a corporate
  email arriving through a non-enforced Connection gets `ssoRequired` instead of a suspended
  link.
- The platform's own OTP-based email rebind/binding path (account security) is subject to the
  same rule: an email on an enforced domain is always refused.

Anti-lock-out guards: `ssoEnforced` defaults to off. Turning it on requires that Connection to
have completed one successful trial or real sign-in, plus an immediately passing configuration
check. While enforcement is active, `issuer`, `clientId` and `redirectUri` are locked (disable
first to change them). Each tenant should keep one break-glass administrator account outside any
enforced domain.

## Admin configuration

Entry point: `/auth-providers` → the **Sign-in methods** tab, editing a standard OIDC-class
method. Only methods published to `client-app` take part in routing; methods published to
`admin-app` cannot declare login domains.

| Field | Meaning |
| --- | --- |
| Login domains | One email domain per line (normalised to lowercase; wildcards, ports and paths are invalid). Domains are unique among enabled methods inside one application — a conflicting save is rejected and names the conflicting method. Disabling or archiving releases the domain |
| Enforce SSO | A switch. Enabling requires a recent successful trial sign-in; once on, accounts on that domain can only sign in through this method |

Saving, enabling/disabling and binding changes invalidate the discovery catalog cache
immediately (a 30-second TTL is the fallback). Every change is written to the audit log; secrets
keep going through `runtimeSecret` storage.

## Configuration contract

Keys only — real credentials are written through the console and stored encrypted by Core; they
never enter the repository or an example:

- Connection `publicConfig.loginDomains: string[]` — declared login email domains (exact match,
  subdomains not included). Consumption policy lives only on the method layer: the source
  (Integration) layer does not carry these keys and rejects them, and disabling a source removes
  all of its derived methods from routing and enforcement.
- Connection `publicConfig.ssoEnforced: boolean` — tenant-level enforced SSO, default `false`
  (again, method layer only).
- Identity Domain `linkPolicy.trustedEmailSources` / `autoLinkEmailSources` — must include
  `oidc-domain-email` before an enterprise IdP's declared-domain email proof is accepted as a
  verified identifier.

## Boundary with existing capabilities

- Same protocol stack as [Admin SSO](AUTH_ADMIN_SSO.md); isolation is expressed by application
  ownership. This capability only affects methods published to `client-app` — `admin-app`
  behaviour is not governed by domain policy.
- A Connection that declares no login domain issues no email proof: its sign-in still completes,
  but the corporate email is not bound. That is deliberate trust-boundary semantics.
- Domain matching is exact and excludes subdomains; multi-domain tenants declare one line each.
  DNS domain-ownership verification is an optional future enhancement.
