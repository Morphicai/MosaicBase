# Client authentication architecture

This document is the map of Mosaic's client-side authentication: what the platform owns, what a
provider owns, how a login becomes a platform session, and where each deeper guide lives.

Three statements set the direction for the whole cluster:

- **Built-in account and password login is the default.** The platform ships its own credential
  provider (`local-password`) and users can sign in without any external service.
- **Better Auth is an optional external provider service.** It is a separate process that a
  deployment may run to gain a hosted method catalog (OTP, passkeys, social sign-in). It is not
  the platform's identity core and no platform capability depends on it.
- **The identity model lives in Core.** Accounts, identity domains, sessions and the RCAM
  ownership rules are implemented in `packages/optimus-api` (package `@mosaic-base/core`,
  directory name `optimus-api` is legacy).

## Scope and responsibilities

The platform is an authentication **broker**: a provider attests *who just authenticated*, while
the platform owns the business account, the ownership of that identity, and the business session.
Business foreign keys reference only the stable `ClientUser.userId` UUID — never a provider
account id.

| Module | Owns |
| --- | --- |
| Provider plugins / drivers | Connection fields, provider scope, inspection and method catalog, authentication interaction, verification of provider proofs |
| Platform control plane | Permissions, credential isolation, integrations/connections, local switches, Realm publication and ordering |
| Runtime | Fixed authentication context, single-use transactions, concurrency and replay protection, admission of proofs |
| RCAM and identity directory | Stable ownership inside a domain, trusted aliases, evidence upgrades, conflicts |
| Platform session | HttpOnly cookie, refresh/logout, revocation, account-security checks |
| Auth SDK / UI | Public configuration, exact-path calls, trusted-user queries and subscriptions; default presentation plus local customization |

Administrative sign-in and client sign-in share **one** unified auth chain and **one** protocol
stack. The separation is expressed in data, not in a second code path: a Realm carries a scalar
`applicationKey` that assigns it to an application (the built-in `client-app` and `admin-app` are
data rows, not types), a login method reaches an application only through a publication record,
and the completion step is chosen by the application row's `completionPolicyRef` lane.

## Design rules

Six rules govern everything below. A layer that steps outside its cell is a bug, not a style
violation.

1. **The platform is a broker, not an IdP.** Providers answer "who authenticated this time"; the
   platform owns accounts, identity ownership and sessions. An enterprise password never reaches
   us.
2. **Each layer does one job.** Applications do not know protocols, the SDK does not know policy,
   the orchestration layer does not speak any particular IdP dialect, and plugins do not know
   applications. Dependencies point downward only.
3. **Registration and consumption are separate.** A provider configuration only answers "where is
   this IdP and what are its credentials". "Who may use it, under what policy" belongs to the
   consumption side. One configuration, many consumers, no duplicated credentials.
4. **Applications are data, not branches.** Adding an application means an authorized
   administrator inserts a row — not an enum extension or an `if` branch. Behavioural differences
   come from capability references on that row, never from type checks.
5. **Untrusted input, snapshot baseline.** At `begin` the transaction freezes {domain, config
   fingerprint, binding version} and compares both places again at completion. A browser callback
   can tamper with anything, so domain, configuration and ownership are whatever the
   server-side transaction record says. Single use, irreversible terminal states.
6. **Security boundaries are data.** Admin and client isolation does not rely on "calling
   carefully"; it relies on fail-closed ownership. A method that does not belong to this
   application's transaction cannot produce a session for it.

## Layers and dependency direction

Dependencies flow one way downward: upper layers consume, lower layers provide, and a lower layer
never imports an upper one.

```mermaid
flowchart TD
    subgraph L2["Application layer (L2 · consumers)"]
        Site["default-site / Portal (built-in front end)"]
        Biz["Business apps (Mosaic users)<br/>SDK consumers · zero identity config"]
        Admin["mosaic-admin (console consumer + control plane)"]
    end
    subgraph SDK["SDK layer"]
        AuthUI["auth-ui login panel"]
        AuthSDK["auth-sdk browser client"]
        ServerSDK["server-sdk service identity / session introspection"]
    end
    subgraph Core["Orchestration layer (Core client-auth)"]
        Chain["Unified auth chain<br/>transactions / begin / callback / complete"]
        Control["Control-plane API<br/>sources / methods / application registration and publication · audit"]
        Store["Three-entity store<br/>sources · methods · applications"]
    end
    subgraph Providers["Provider implementations"]
        Registry["OnboardingRegistry + adapters"]
        Drivers["Drivers (generic-oidc / local-password / feishu …)"]
    end
    subgraph Contract["Contract layer (pure types)"]
        Pkg["@mosaic-base/auth-provider-contract"]
    end

    L2 -->|"compose panels and sessions through the SDK only<br/>no IdP protocol knowledge"| SDK
    SDK -->|"HTTP to public chain endpoints + control-plane endpoints"| Core
    Core -->|"resolve driver by driverKey<br/>registered at startup through the registry"| Providers
    Providers -->|"implements<br/>(the MF loader is a deployment escape hatch)"| Contract
```

Current physical shape: the orchestration layer and the provider implementations both live inside
`optimus-api`; the SDK and contract packages are already independent. The application and SDK
layers are the consumption surface — their shape is expected to stay stable — so changes
concentrate in the orchestration layer and the Admin console.

## Configuration and data relationships

```mermaid
flowchart TD
    Catalog["Deployment code and capability catalog"] --> Integration["Provider source (Integration)<br/>pure registration: protocol config + credentials"]
    Integration --> Directory["Adapter method catalog"]
    Directory --> Connection["Login method (Connection)<br/>consumption handle: the policy carrier"]
    Connection --> Binding["Publication record (Binding)<br/>method × application entry Realm"]
    Realm["Application entry Realm<br/>holds the applicationKey scalar"] --> Binding
    Realm --> App["Application<br/>capability refs: session issuance + completion policy"]
    Realm --> Domain["Identity Domain"]
    Domain --> Account["Platform ClientUser UUID"]
    Account --> External["ExternalIdentity: in-path subject"]
    Account --> Canonical["CanonicalIdentity: trusted anchor"]
    Account --> Identifier["AccountIdentifier: formal alias"]
    Account --> Session["Platform business session"]
```

- A **Realm** decides which paths an application exposes; an **Identity Domain** decides the
  unique-ownership scope for email, phone and username. Names and rules are administrator-defined;
  there are no built-in regions.
- An **Integration** is a real provider instance and carries only "where is this IdP, what are its
  credentials". A **Connection** is the consumption handle and carries login policy
  (`loginDomains`, `ssoEnforced`). One instance can yield several methods, and one brand can come
  from several instances; a derived method with an empty `credentialRef` falls back to its source
  row.
- An **Application** is a data row. Beyond the built-in `client-app` / `admin-app`, adding an
  application is an authorized administrator inserting a row whose `sessionIssuerRef` /
  `completionPolicyRef` reference registered capabilities — no code branch. A Realm belongs to an
  application through its scalar `applicationKey`; methods never carry an application scalar, so a
  method reaches an application only through a publication record.
- A **Binding** is the "method × application entry" publication record. It decides which Realm
  exposes the method and how it is presented. Newly discovered methods are not published
  automatically; unpublished methods are absent from that Realm's `public-config`, and the unified
  chain's ownership gate decides which applications a method may serve.
- `ExternalIdentity` fixes path, issuer and subject; `CanonicalIdentity` stores the admitted
  anchor; `AccountIdentifier` stores proven aliases that are currently usable for lookup.

Unique keys and conflicts are specified in [Account identifier model](AUTH_ACCOUNT_IDENTIFIER_MODEL.md),
the abstractions in [RCAM](AUTH_RCAM_MODEL.md), and the sign-in orderings in
[Repeated sign-ins across providers](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md). Shared versus isolated
domains are shown in [Realm and Domain examples](AUTH_REALM_DOMAIN_EXAMPLES.md).

## Onboarding, probing, and publication

The console flow is **source → login method → application publication**. A plugin owns the
provider fields, the missing-configuration hints and the official console link; the platform
consumes the safety result. Ordinary onboarding never requires managing OAuth inside the
platform, and never re-configures an upstream third-party application that already lives in
Supabase or Auth0.

A **probe** reads public settings or protocol metadata. It starts no login, creates no user and
no session, and reports scope, observation time, config version and unknowns. A ready catalog does
not prove every method works, and a public switch does not prove that callbacks, email or SMS can
actually be delivered.

Publication depends on deployment support, configuration checks, local licensing, explicit
disable evidence and the Realm binding. A trial sign-in is optional development verification, not
a publication prerequisite. By default a failed probe does not revoke an independently valid
runtime; strict freshness policies must be configured explicitly.

| Control action | New sign-ins | Effect on existing sessions / dependencies |
| --- | --- | --- |
| Pause a source/method or unpublish it | Denied for that scope | Kept, still subject to session and account-security policy |
| Disable and end existing sessions | Denied for that scope | Invalidated per revocation version/status |
| Delete a source with no user consumption | Local config and exclusive dependencies cleaned up | Deletion is refused while any identity, anchor or session dependency exists |

Names and ordering never change identity ownership. A source that is already in use cannot be
re-interpreted as a different source by editing its issuer or instance scope; replacing a source
requires a new instance and an explicit link.

## Login modes

Public methods expose `mode: form | redirect | custom-ui` together with `name/slug/icon`, an
optional `logo`, and an exact `connectionKey`. Slug and logo drive presentation only; they grant
no identity trust.

| Mode | Interaction |
| --- | --- |
| `form` | Adapter-owned fields, rules, actions and steps rendered by the default renderer |
| `redirect` | The provider's real authorization URL and server-side callback (OIDC code/state + PKCE) |
| `custom-ui` | A component registered in deployment code that receives the transaction through a bridge |

All three converge on the same server-side proof verification, then capability and domain
admission, RCAM resolution and the platform session. Front-end success flags, user claims and a
`confirmed` progress state never create a session by themselves. `Challenge` polling is an
optional aid, not a fourth mode.

The interface contract, endpoints, custom-component registration and security lifecycle are
specified in [Three login modes](AUTH_LOGIN_MODES_DESIGN.md).

## Unified auth chain: transaction state machine

The chain is a five-step state machine. Only two things are persisted: the transaction audit row
(`op_auth_transaction`, four statuses) and the transaction context (authentication state store —
DB-atomic or Redis). A session is issued only in a terminal state.

```mermaid
stateDiagram-v2
    [*] --> Pending: begin succeeds<br/>(validate first, then persist; all three keys roll back together)
    Pending --> Pending: challenge polling<br/>(same four-point checks; confirmed ≠ authenticated)
    Pending --> Expired: TTL elapsed before consumption
    Pending --> Consumed: complete succeeds<br/>(atomic consumeTransaction, replay-proof)
    Pending --> Failed: any gate check fails
    Consumed --> ClientSession: client exit<br/>resolveOrCreate + issueFor
    Consumed --> AdminTicket: admin exit<br/>prebind hit → one-time ticket → BFF exchanges it
    Consumed --> PendingLink: identity linkable<br/>(≤300s hold, waiting for the old account to confirm)
    Consumed --> VerificationRequired: evidence upgrade needed (OTP …)
    Expired --> [*]
    Failed --> [*]
    ClientSession --> [*]
    AdminTicket --> [*]
```

**Gate sequence at completion** (the order *is* the security semantics):

1. Atomically consume the transaction (replay is rejected outright), then check freshness.
2. Source availability: realm and connection are still `enabled` and `driverKey` is unchanged.
3. **Application ownership (gate 3)**: the transaction's `applicationKey` must be a member of the
   method's published application set (a method × application-entry publication record must
   exist), and `realm.applicationKey` must equal the transaction's application key (realm-drift
   check), and `identityDomainId` must match. Ownership is frozen from server-side data at `begin`;
   the callback request cannot declare an application.
4. **Snapshot baseline**: `configFingerprint` and `binding.sessionVersion` must equal the values
   frozen at `begin`. The fingerprint hashes only a protocol key allowlist (issuer, clientId,
   redirectUri …), so a protocol change invalidates in-flight transactions while a pure policy
   change (`loginDomains`/`ssoEnforced`) does not. The whole set is re-checked once more after the
   driver returns.
5. Protocol verification is the driver's job (OIDC checks state/nonce/PKCE/signature), and its
   output is sanitised: no sensitive fields, `connectionId` matches, contact proofs fall inside a
   60-second window and carry driver evidence capability.

**Three invariants**: a transaction is consumed exactly once and terminal states are irreversible;
`begin` freezes the baseline and `complete` compares it in two places; the completion exit looks
only at the application ownership recorded on the transaction and dispatches through that
application row's `completionPolicyRef` lane (client → `client-jit` issues a session, admin →
`admin-prebind` issues a one-time ticket). There is no branch on an application key value
anywhere, and the browser cannot forge any of it.

Implementation: `packages/optimus-api/src/system/client-auth/providers/auth-provider-runtime.service.ts`
(`start()`, `challengeStatus()`, `completeTransaction()`).

## SDK, UI and SSR

The dependency direction is `auth-ui → auth-sdk → platform Auth API`; the business `client-sdk`
does not implement authentication. The SDK uses an injected transport and depends on neither
React, the DOM nor any provider SDK. An unavailable explicit path returns an error — it never
forwards credentials or a callback to a different provider.

`onAuthStateChange` reports initialization, sign-in, sign-out, refresh and user updates. Across
tabs only invalidation notifications propagate, followed by a session re-query; network failure
and "not signed in" stay separate. SSR creates a client per request, isolates cookies and uses
`no-store`; the writable response boundary is responsible for forwarding refresh cookies.

The default UI is an input tab on top, form/custom content in the middle and redirect icons at
the bottom. Logos resolve in this order: application `renderMethodIcon` override, adapter logo,
standard slug icon, local icon key, generic icon. Components come from a deployment-code registry
— no code pointed at by supplier JSON is ever executed. See [UI presentation](AUTH_UI_PRESENTATION.md)
and the [auth-sdk usage guide](../packages/auth-sdk/README.md). There is no `auth-next` /
`auth-native` package and no native token delivery.

## Current provider capability matrix

| Source | Current implementation | Conditions and limits |
| --- | --- | --- |
| Built-in platform credentials | Native username/password policy and platform accounts | The public policy decides whether the entry is shown; a reserved phone field is not native SMS login |
| Auth0 / standard OIDC | Hosted authentication for an existing application, trusted path with correct configuration | Protocol inspection does not enumerate internal connections; the upstream application is configured in the provider's own console |
| Supabase | Configured redirect social sign-in, email+password, phone OTP | Project URL and public/anon key; delivery and third-party configuration are maintained upstream; the anonymous runtime is not implemented |
| Better Auth | Separate service, hosted method catalog, settings console, exact OIDC | SMTP/SMS/third-party applications must be configured; method readiness and project publication are separate decisions |
| Enterprise OIDC (tenant SSO) | Standard OIDC straight to the enterprise IdP: email-domain discovery (identifier-first), tenant-enforced SSO, JIT account creation and admission of declared-domain emails | Exact domain match, rate-limited discovery against enumeration, lock-out guards on `enforced`; SAML and SCIM are explicitly deferred. See [Tenant SSO domain routing](AUTH_TENANT_SSO.md) |
| Admin SSO | Enterprise identity sources for the console: pre-bound `issuer + subject`, no auto-registration, one-time ticket exchanged for a session | Same chain as client sign-in; isolation is data (Realm `applicationKey` + publication records + the `admin-prebind` completion lane). Both OIDC-class providers and Feishu can be configured in the UI. See [Admin SSO](AUTH_ADMIN_SSO.md) |
| Third-party extensions | Deployment-registered Config/Inspection/Runtime plus components | Real execution and proof capability must be admitted; a self-declared catalog cannot widen trust |

There is no direct Google source in the console catalog — Google sign-in arrives through a
provider catalog instead (Better Auth or Supabase). Better Auth's 24 catalog entries and their
prerequisites are listed in [Better Auth management](AUTH_BETTER_AUTH_MANAGEMENT.md); the Supabase
phone flow is in [Supabase phone OTP](AUTH_SUPABASE_PHONE_OTP.md).

## Deployment and persistence

Structure is maintained by each service's unified TypeORM migrations. The default single-instance
setup uses a persistent SQLite file with database-atomic authentication state and an ordinary
in-memory cache; Redis is an optional backend. Production authentication state requires atomic
semantics, explicit failure behaviour and a separate key boundary — see
[Cache and authentication state](CACHE.md). Readiness reports actual database persistence,
atomic state and instance limits separately; satisfying those conditions does not stand in for
deployment, HTTPS, persistence or provider acceptance.

## Verification boundary

Acceptance is recorded per evidence class: fixtures, real local services, and real cloud
authorization. QR-code and device-confirmation flows are extensible, but no scanned-code provider
exists in the repo. Cloud social sign-in, message delivery, and cross-provider proof comparison
are **unverified** and must be accepted per provider under their own conditions — they cannot be
inferred from a catalog switch. The reusable entry point is the
[acceptance guide (Chinese)](AUTH_ACCEPTANCE.md); normative behaviour is defined under
[openspec/specs](../openspec/specs) and implementation details are checked against the exported
types and source.

## Related documents

| If you want to… | Read |
| --- | --- |
| Understand the ownership model | [RCAM model](AUTH_RCAM_MODEL.md) |
| Check tables, unique keys, proofs and conflicts | [Account identifier model](AUTH_ACCOUNT_IDENTIFIER_MODEL.md) |
| See what happens on repeated sign-ins | [Repeated sign-ins across providers](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md) |
| Configure realms and domains | [Realm / Domain examples](AUTH_REALM_DOMAIN_EXAMPLES.md) |
| Build against the three modes | [Three login modes](AUTH_LOGIN_MODES_DESIGN.md) |
| Customize the panel | [UI presentation](AUTH_UI_PRESENTATION.md) |
| Implement a provider plugin | [Provider extension protocol](AUTH_PROVIDER_EXTENSION_PROTOCOL.md) |
