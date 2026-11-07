# Supabase phone OTP

Normative spec: `openspec/specs/supabase-phone-otp`. Delivery and identity-verification
conditions are below.

## Responsibilities and runtime conditions

The Supabase adapter declares `slug` / `name` / `icon`, a unique `connectionKey` and `mode: form`,
and owns sending, code entry, resending and verification. The platform owns transaction security,
admission of identity evidence, RCAM ownership and the business session. The SDK passes generic
actions through, Auth UI renders from the current schema, and no supplier-specific API is added.

Only the original source's project URL and its Publishable / valid anon public key are used. The
SMS vendor, regional restrictions, code lifetime and provider rate limits are managed by Supabase;
no Admin Secret Key, no management OAuth and no SMS vendor configured inside the platform. See
[Supabase phone login](https://supabase.com/docs/guides/auth/phone-login).

An enabled upstream `external.phone` means the adapter *can* offer the method — it does not
guarantee an SMS is actually delivered. If the provider has Captcha enabled, the current form
needs a Captcha input before sending; disabling a security check is never an acceptable runtime
fallback.

## Console and front-end setup

1. Configure Phone/SMS in the Supabase console, then return to the platform and run the check on
   the original source. The check only reads public settings — it sends no code.
2. Import the phone method, then publish it to the target project. Email, Google and other paths
   can stay as they are; the provider's public key does not need re-configuring.
3. The client reads that Realm's `public-config` and shows the phone method. The SDK selects the
   path by exact `connectionKey`; the slug is for display and grouping only.
4. The user enters a phone number with its country code and requests a code. An ordinary sign-in
   never creates a provider account — an account is created only when the source allows
   registration *and* the user explicitly chooses to register.

The Domain's `trustedPhoneSources` does not change by default. An administrator can select
`supabase-phone-otp` as a trusted evidence source under **Advanced** before a phone unique alias
is created for that Domain; without it, sign-in still works through the stable provider identity.
That setting is independent of publishing the login button.

## Call flow

```mermaid
sequenceDiagram
    participant UI as Auth UI
    participant SDK as SDK
    participant Core as Auth Runtime
    participant Adapter as Supabase OTP Driver
    participant Supplier as Supabase Auth
    participant Directory as RCAM / Session
    UI->>SDK: begin(connectionKey, operation)
    SDK->>Core: start a fixed-context transaction
    Core-->>SDK: transactionId + private owner token + phone form
    UI->>SDK: invoke(send, phone)
    SDK->>Core: owner + send + values
    Core->>Adapter: fixed source and operation
    Adapter->>Supplier: POST /otp (phone, channel=sms, create_user)
    Adapter-->>UI: OTP form + safe notice + resend.availableAt
    UI->>SDK: invoke(verify, code)
    Core->>Adapter: original transaction and private phone number
    Adapter->>Supplier: POST /verify (saved phone, token=code, type=sms)
    Supplier-->>Adapter: JWT + user
    Adapter->>Adapter: verify JWT, subject, phone confirmation and consistency
    Adapter-->>Core: server-side identity + verifiedPhone
    Core-->>SDK: one-time completionTicket
    SDK->>Core: finish(owner, completionTicket)
    Core->>Directory: identity admission and user ownership
    Directory-->>SDK: platform HttpOnly cookie session
    SDK-->>UI: read the session, notify SIGNED_IN
```

The `create_user` flag on the send request is `false` for sign-in and `true` only for an explicit
sign-up that the upstream permits. A successful send creates no platform user, ticket or session.
`/verify` uses the phone number held in private `adapterState` and it cannot be replaced by later
values. See [send OTP](https://supabase.com/docs/reference/javascript/auth-signinwithotp) and
[verify OTP](https://supabase.com/docs/reference/javascript/auth-verifyotp).

Resending is cooled down for at least 60 seconds, the UI shows the countdown, and both the runtime
and the driver enforce it. The current code allows at most five failed attempts before the flow
restarts. Provider errors are mapped to fixed messages — the original error, the number, the code
and the token are never echoed. Resending for the same number starts a new attempt cycle, still
bounded by the transaction lifetime, the request budget and the provider's rate limit.

## Identity and data

- The JWT's issuer, audience and expiry are verified, along with `user.id = sub`. HS256 is
  verified through the provider's `/user`; RS256/ES256 are signature-checked through JWKS.
- The returned number must match the transaction's fixed number and carry a valid
  `phone_confirmed_at`. A `supabase-phone-otp` / `sms-otp` evidence record is generated; a
  front-end `phoneVerified` flag is never proof of ownership.
- The provider-account anchor keyed by Integration + Domain + Supabase subject stays stable, so
  the same user signing in through email/password, Google or phone reuses one platform UUID.
- When the Domain trusts that phone evidence it writes an `AuthAccountIdentifier`; the unique key
  remains Domain + kind + number digest. A new subject colliding with an existing phone number
  requires the old account to re-authenticate independently — a fresh OTP alone neither takes over
  nor silently merges.
- A pending-link ticket holds the phone evidence and its timestamp. After the evidence upgrade it
  links to the original account, the phone alias is neither duplicated nor moved, and the ticket is
  single-use.
- Session and profile share one safe profile projection returning plain `phone`, a separate
  `phoneSource` and `phoneVerified`. An external snapshot never writes into `ClientUser`'s globally
  unique phone column, and no password or provider token is stored.

## Automated checks and manual experience

Run from the repository root:

```sh
pnpm --filter @mosaic-base/auth-provider-contract test
pnpm --filter @mosaic-base/auth-sdk test
pnpm --filter @mosaic-base/auth-ui build
pnpm --filter @mosaic-base/core exec jest --config jest.unit.config.js --runInBand --runTestsByPath \
  src/system/client-auth/providers/__tests__/supabase-phone-otp.provider.spec.ts \
  src/system/client-auth/__tests__/auth-form.http.sqlite.spec.ts \
  src/system/client-auth/onboarding/__tests__/provider-inspection.http.sqlite.spec.ts
node scripts/auth-phone-otp-ui-e2e.mjs
node scripts/auth-form-ssr-check.mjs
```

Driver tests use a controlled Supabase HTTP fixture to cover send/resend/registration switches,
error masking, bounded retries and rejection of mismatched identities. The HTTP/SQLite suites run
the real Nest controller, cache, RCAM, encrypted aliases and cookie session, covering same-subject
reuse, refresh, logout, replay, conflicts and old-account evidence upgrades.

`auth-form.http.sqlite.spec.ts` starts a real local API and then runs
`scripts/auth-phone-otp-cli-e2e.mjs` as a child process; that script reuses the CLI's
`ApiClient`/`ActorSession` and the SDK to complete send, retry, cooldown, ticket and cookie
handling, then checks persistence, refresh and logout through separate CLI commands. It applies
only to that fixture: no real SMS is sent, and no fixed scenario engine or CI job is added.

The browser script runs the real Portal and Auth UI with an explicitly labelled API/SMS fixture,
covering input, countdown, resend, error retry, explicit sign-up, session recovery, logout and the
ownership-conflict notice.

Number format and country-code handling belong to the adapter; validation errors come back as a
correctable `form.notice`, a non-sensitive number may be preserved while password/OTP fields are
cleared. Real delivery depends on the configured upstream SMS channel — automated fixtures send no
messages.
