# RCAM — the Realm–Connection–Account model

> **RCAM = Realm–Connection–Account Model.** It is the name Mosaic gives its authentication and
> account-ownership model. It is not an industry standard and it is not an authorization model.

RCAM answers one question with three abstractions: a **Realm** decides the entry point and its
Identity Domain, a **Connection** names the provider path that actually runs, and an **Account** is
the final stable `ClientUser.userId`. External identities, verified identifiers and evidence link
a Connection to an Account; a session is issued only after ownership is resolved.

```mermaid
flowchart LR
  R[Login paths published by a Realm] --> T[Authentication transaction]
  P[Provider identity proof] --> T
  T --> M[RCAM ownership decision]
  D[Identity Domain policy] --> M
  X[Bound external identity] --> M
  A[Currently verified email / phone aliases] --> M
  M -->|LINK / CREATE| U[ClientUser.userId]
  M -->|PENDING / CONFLICT / REJECT| H[Evidence upgrade or conflict handling]
  U --> S[Platform session]
```

Current capability status, the deployment shape and what remains unverified are documented in
[Client authentication architecture](AUTH_ARCHITECTURE.md).

## The three abstractions

| Abstraction | Question it answers | Key relationships |
| --- | --- | --- |
| **Realm** | Which entry point is used to sign in? | Points at an Identity Domain; publishes one or more Connections |
| **Connection** | Which provider path is used? | Corresponds to one fixed authentication transaction and yields the upstream identity |
| **Account** | Which platform account owns this sign-in? | The stable `ClientUser.userId`; can bind many external identities and verified identifiers |

The main chain is `Realm → Connection → verified identity and evidence → Account → platform
session`. The **Identity Domain** is the *scope* of account ownership; `ExternalIdentity`,
`CanonicalIdentity` and `AccountIdentifier` are the *basis of binding*. They are not optional —
they are simply not the top level of the model's name.

## Related data

| Object | Role in the model |
| --- | --- |
| `IdentityDomain` | Scope of ownership and uniqueness; several Realms may share or isolate one, as configured by an administrator |
| `Realm` | Publishes login paths, interaction and session requirements; it does not by itself decide cross-provider account ownership |
| `Connection` | One fixed provider + authentication method path; the transaction is pinned to it |
| `ClientUser.userId` | Stable platform account id; business data references it — email and phone are never primary keys |
| `ExternalIdentity` | `(domain, connection, issuer, subject) → userId`; a repeat sign-in by the same provider identity hits this first |
| `CanonicalIdentity` | Reused canonical key when an adapter proves the same upstream raw identity across paths, e.g. Google `iss + sub` |
| `AccountIdentifier` | Currently verified email / phone / username alias; within one Domain a value formally belongs to at most one account, and one account may hold several distinct emails |
| `Evidence` | Source, subject, time and verification method of this authentication or identifier check; a profile snapshot or a front-end boolean is not evidence |
| `DomainPolicy` | Which evidence may auto-link, when the old account must re-authenticate, and how an unresolvable new identity is handled |

## The decision function

For an authenticated transaction, let `resolve(domain, connection, externalIdentity, evidence, policy)`
return:

| Result | Meaning |
| --- | --- |
| `LINK(userId)` | Evidence allows binding the new path to an existing account, or the exact external identity already belongs to it |
| `CREATE` | No owned target exists and the registration policy allows it; `ClientUser` and the verified binding are created atomically |
| `PENDING` | The provider authenticated, but ownership or identifier control is not proven enough; a time-limited link/verification transaction is kept and no rights of a candidate old account are granted |
| `CONFLICT` | Different bound identities or identifiers point at different users; the existing ownership is kept and the case goes to audit and explicit handling |
| `REJECT` | Authentication failed, the path is disabled, the transaction replayed, or a non-negotiable security rule was broken |

Resolution order: **exact external identity → trusted canonical identity → verified identifier
candidates and Domain policy → create / pending / conflict**. Only `LINK` and `CREATE` may issue a
platform session after ownership is settled; `PENDING` is not a sign-in to the candidate account.
Whether a new identity with an unverified email may create an independent account at all is an
explicit registration-policy choice — and if it does, the unverified email is never written as a
formal alias and the two business datasets are never silently merged later on the strength of
matching values.

## Constraints that must hold

1. **Unique inside the domain.** A current verified login alias `(domain, kind, normalized-value)`
   belongs to at most one `userId`. The key does not include the Connection, so aliases are not
   duplicated per provider. One `userId` may hold several distinct emails; the model does not
   decide whether two addresses belong to the same human.
2. **Stable identity beats mutable profile.** The same Google `sub` or GitHub user id still lands
   on the bound `userId` even if the primary email changed. Binding status of the old and the new
   address is handled separately — ownership of an external identity is never rewritten by an
   email change.
3. **Evidence and authorization are separate.** Two providers returning the same email produce a
   *candidate* only. It auto-binds when the email's verification source is trusted and the Domain
   policy allows it; otherwise evidence is required. Addresses change, so a sensitive target
   account may demand old credentials independent of that email.
4. **Unverified data never takes over an account.** Unverified emails and phone numbers occupy no
   formal alias and cannot give the person who later verifies that value any password or account
   rights left behind by whoever filled it in first.
5. **Conflicts are never merged silently.** Identities already owned by different `userId` rows
   do not get re-bound because an email later matched. Account and business-data merging is a
   separate, audited operation.
6. **Ownership lands atomically.** Accounts, identities and formal identifiers rely on database
   unique constraints and transactions for concurrency. The platform session is issued only after
   the decision succeeds.

## Repeated sign-in examples

| First sign-in | Second sign-in | RCAM ruling |
| --- | --- | --- |
| Auth0 Google, verified email E, creates U1 | Supabase Microsoft proves trusted E | Look up the exact identity first; on a miss, look up E → U1. If the Domain permits trusted auto-link, `LINK(U1)`; otherwise `PENDING`, and `LINK(U1)` after the old account proves itself |
| Google, verified E, creates U1 | Microsoft merely claims E, unverified | E cannot authorize by itself. Bind the Microsoft identity after re-authenticating the old Google account, otherwise `PENDING` — or create an independent account under an explicit registration policy without binding E |
| Microsoft merely claims E, no formal owner | Google proves trusted E | The unverified claim does not occupy E. Google may `CREATE` a user and bind E under the registration policy; Microsoft must authenticate again later and bind per policy |
| GitHub user id bound to U1, email moved from E1 to E2 | Same GitHub user id signs in again | The exact external identity links straight to `LINK(U1)`; E2's verification and occupation are handled separately, and whether E1 is retained is handled separately too |

Full sequence walkthroughs for these branches — including the "email verified only later" case —
are in [Repeated sign-ins across providers](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md); tables and unique
indexes are in the [Account identifier model](AUTH_ACCOUNT_IDENTIFIER_MODEL.md).

## Relation to RBAC

RBAC asks **what an existing subject may do**. RCAM asks **which platform Account this identity —
authenticated from a given Realm through a given Connection — belongs to**. They run at different
stages: RCAM fixes the `userId` and the session first, and business authorization then evaluates
what that session may reach.
