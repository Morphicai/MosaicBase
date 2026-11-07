# Ownership resolution across repeated sign-ins

Worked scenarios for what happens when the same person signs in through different providers, or
through the same provider with different verification states. The decision function, the
constraints and the compact decision table live in [RCAM](AUTH_RCAM_MODEL.md); this page walks
the ordering rules step by step. Table structure and unique keys are in
[Account identifier model](AUTH_ACCOUNT_IDENTIFIER_MODEL.md).

Notation: **E** stands for one email address. Only an E that a driver verified and the Domain
admits counts as a *trusted* E — a plain display email never occupies a formal unique key. Every
example assumes no matching stable subject or anchor already exists. If the provider has already
bound both methods to one upstream account, the platform reuses that stable ownership first and
does not create a second user just because the method names differ.

## 1. Verified Google, then unverified Microsoft

```mermaid
sequenceDiagram
    participant G as Google path
    participant M as Microsoft path
    participant D as Platform directory
    G->>D: first identity + trusted E
    D->>D: create A, stable identity, formal E
    M->>D: new subject, display E only
    D->>D: do not look up or claim A by display E
    D-->>M: admit or register an independent ownership per policy, or require evidence
```

Two subjects cannot be assumed to be one human because their email strings match. If Microsoft
later maps to its own stable B, a subsequently verified E does not move B onto A — E's formal
ownership stays with A.

## 2. Unverified Microsoft, then verified Google

```mermaid
sequenceDiagram
    participant M as Microsoft path
    participant G as Google path
    participant D as Platform directory
    M->>D: first stable subject, display E only
    D->>D: B may be created, but E is not bound; or hold for evidence per policy
    G->>D: new subject + trusted E
    D->>D: E has no formal owner yet → create A and bind E
    M->>D: same bound subject authenticates again and now proves E
    D-->>M: still returns B; E belongs to A and is not transferred
```

Two users may display the same email; a formal alias has exactly one owner. If Microsoft did not
create a user or stable mapping the first time, a later sign-in that supplies a trusted E may
reuse A under the auto-link policy. An already bound subject is never re-interpreted because an
email changed.

## 3. Unverified email account, then Google

- If the provider requires email confirmation and returns `verificationRequired`, the platform
  creates no business session. The person re-enters the ownership flow later with the provider's
  real identity and a trusted proof.
- If a native or provider account B already exists but E never became a formal alias, Google may
  establish A from its own trusted identity. B is not merged into A just because both display the
  same address.
- If E is already B's formal alias, the new Google identity must satisfy the auto-link policy.
  Protected candidates — a local password account, for instance — require independent proof of the
  old account first.

## 4. Both paths prove the same trusted email

```mermaid
flowchart TD
    First[First path proves E and owns A] --> Second[Second path is a new identity and proves E]
    Second --> Policy{Do source age and account security allow auto-link?}
    Policy -->|Yes| Link[Second identity joins A]
    Policy -->|No| Reauth[link_required: the old account re-authenticates on its own]
    Existing[Second identity already owns B] --> Stable[Stays B; A's formal E is not transferred]
```

Phone numbers are subject to the same Domain unique keys, but control of a new number never proves
ownership of the old account. Account merges and business-data migration are never a side effect
of email string matching, and a plain binding API cannot bypass ownership that already exists.

## Related documents

- [RCAM model](AUTH_RCAM_MODEL.md) — the decision function, its order and its invariants.
- [Account identifier model](AUTH_ACCOUNT_IDENTIFIER_MODEL.md) — tables, unique indexes, conflicts.
- [Phone OTP risk boundaries](AUTH_PHONE_OTP_RISK.md) — number recycling and single-factor limits.
