# Account, identity and identifier model

## What uniqueness actually constrains

A platform business user is only ever the stable UUID `ClientUser.userId`. Uniqueness means that
inside one Identity Domain a formal identifier or a trusted identity anchor belongs to at most one
user. It does **not** mean one human or one display email maps to exactly one user.

A Realm is the login entry point; a Domain is the ownership boundary. Administrators create both
and choose whether domains are shared or isolated — no region is built in. Email, phone and
username are independently optional login aliases: a user is never required to hold all three, and
they are not three database primary keys.

## Data relationships

```mermaid
erDiagram
    DOMAIN ||--o{ REALM : scopes
    DOMAIN ||--o{ IDENTIFIER : owns
    DOMAIN ||--o{ EXTERNAL_IDENTITY : scopes
    DOMAIN ||--o{ CANONICAL_IDENTITY : scopes
    CLIENT_USER ||--o{ IDENTIFIER : binds
    CLIENT_USER ||--o{ EXTERNAL_IDENTITY : authenticates
    CLIENT_USER ||--o{ CANONICAL_IDENTITY : anchors
    CLIENT_USER ||--o{ SESSION : opens
    REALM ||--o{ SESSION : enters
    CONNECTION ||--o{ EXTERNAL_IDENTITY : proves
    CLIENT_USER {
      uuid user_id PK
    }
    IDENTIFIER {
      bigint identity_domain_id FK
      uuid user_id FK
      string identifier_kind
      string lookup_digest
      datetime verified_at
    }
```

| Table / object | Core relationship |
| --- | --- |
| `op_biz_client_user` | Stable `user_id`; every business foreign key points here |
| `op_auth_identity_domain` / `op_auth_realm` | The Domain's `linkPolicy`; the Realm selects a Domain and an entry point |
| Integration / Connection / Realm binding | Provider instance, execution path and project publication |
| `op_auth_external_identity` | Domain + Connection + issuer + subject → `userId` |
| `op_auth_canonical_identity` | Domain + trusted issuer/subject anchor → `userId` |
| `op_auth_account_identifier` | Domain + kind + HMAC digest of the normalised value → `userId` |
| claim/challenge rows and identifier audit | Pending, expired, rebind/unbind history; they never occupy a formal lookup key |
| `op_auth_session` | User, Realm, path, authentication time, revocation and account-security context |

Entities and services:
[identifiers](../packages/optimus-api/src/system/client-auth/entities/auth-account-identifier.entity.ts),
[external identities](../packages/optimus-api/src/system/client-auth/entities/auth-external-identity.entity.ts),
[anchors](../packages/optimus-api/src/system/client-auth/entities/auth-canonical-identity.entity.ts),
[ownership service](../packages/optimus-api/src/system/client-auth/client-identity-directory.service.ts).

## Database constraints

- `UNIQUE(identity_domain_id, identifier_kind, lookup_digest)` — a formal email/phone/username is
  unique inside its Domain. The key excludes the Connection, so alias ownership is not copied once
  per provider.
- `UNIQUE(identity_domain_id, connection_id, issuer, subject)` — one external subject can never
  point at two users.
- `UNIQUE(identity_domain_id, canonical_issuer, canonical_subject)` — a trusted anchor is unique
  within the Domain and can join different paths.

Identifier values pass through one normalisation function; lookup uses a keyed digest and stored
display values are encrypted where needed. A plain `profile.email` column, a nickname or a
front-end "success" claim can never stand in for the ownership index. One user may hold several
formal aliases.

## Ownership resolution order

1. The runtime first verifies this identity, its claimed source and its timestamp; the directory
   then reads that Domain's policy.
2. **Exact `ExternalIdentity` already exists** → return that user and refresh display profile data.
   A new contact value binds only if it is still unoccupied — it never takes an alias from
   someone else.
3. **A trusted anchor is already owned** → reuse the stable user. When several anchors point at
   different users it is a conflict, never a silent merge.
4. **The new identity carries a trusted email** → look for a formal-alias candidate. It is reused
   only when both proof sources permit auto-link *and* the existing account meets the security
   conditions. A candidate with a local password, or one that fails those conditions, requires an
   independent old-account re-authentication.
5. **The new identity only has a phone-number candidate** → without a stable anchor, independent
   account proof is required. Control of the current number alone cannot take over an old account.
6. **No candidate** → create the user and its stable identity under the admission/registration
   policy. Unverified claims never grab a formal unique key, and an unverified email without a
   stable anchor may be held for evidence under a `pending` policy.

Concurrent first sign-ins converge through transactions and unique indexes — never through a
read-then-insert at the application layer.

## Email changes and late verification

Stable subjects outrank email: when an upstream such as GitHub changes the primary address, the
same bound issuer/subject still lands on the original `userId`. Verification and occupation of the
new address are handled separately; if that address already belongs to another user, the current
implementation keeps the original account, does not move the alias, and does not merge anyone's
business data.

Two unbound identities that can each prove a trusted, Domain-allowed email may end up on one
account. If one of them was already bound to a different account, verifying the email later does
not rewrite that stable mapping. The worked branches are in
[Repeated sign-ins across providers](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md).

Brand names such as Google or Microsoft are not proof. Any additional upstream anchor or
`verifiedEmail`/`verifiedPhone` must be checked by an admitted driver: an ordinary `email` /
`email_verified` claim, user-editable metadata or a front-end value is never enough to auto-link.
An adapter that does not ship the capability cannot claim cross-provider merging support.

## Management, binding and recovery

A Domain chooses which email/phone proof sources it trusts and which auto-link policies it allows.
Publishing login methods on a Realm and choosing a Domain's ownership policy are two separate
decisions. Rebinding or unbinding requires a recent authentication of the current account, proof
of the new identifier, and the configured notification channels — when no delivery channel is
configured those operations are refused.

An identifier already owned by someone else returns a controlled conflict: no profile data is
leaked and nothing is seized. Disputes only record their disposition — no user or business table
is migrated automatically. Identical strings across different Domains never link anything.
Number recycling and single-factor limits are covered in
[Phone OTP risk boundaries](AUTH_PHONE_OTP_RISK.md).
