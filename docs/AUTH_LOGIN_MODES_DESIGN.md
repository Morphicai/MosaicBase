# Three login modes and the adapter login component

The normative interface is the exported types plus `openspec/specs/auth-login-modes`. This page
is the working reference for the three modes, the runtime endpoints and the security lifecycle.

## 1. Responsibilities

Only `mode: form | redirect | custom-ui` exists. OTP codes, magic links and QR codes are provider
authentication capabilities, not additional top-level modes. There is no shared `useAuthFlow`;
each adapter owns its login steps and field semantics.

| Layer | Owns |
| --- | --- |
| Server-side adapter | Returning the mode / form / local component key; running provider actions; verifying identity proofs |
| Login component | Its own input, steps, retry, waiting, cancellation and layout |
| Auth UI | Method selection, default form, loading registered components, current transaction lifecycle, trusted completion notifications |
| SDK | Configuration, begin, invoke, finish, cancel, trusted-user queries and state subscriptions — no React, no DOM, no provider SDK |
| Platform runtime | Fixing Realm/Domain/Connection, admission and concurrency protection, verifying completed credentials, RCAM and the platform session |

`FormSchema` is a tool for the default renderer; it is never required from a `custom-ui`
component. A provider may use its own components, hooks or internal state machine. The native
password `credentialRequest` policy stays the authority for its own real policy and is not a form
model for other providers. The full field and action schema is specified in the
[FormSchema requirements (Chinese)](history/auth/designs/AUTH_FORM_SCHEMA_REQUIREMENTS.md).

## 2. The three modes

```ts
type AuthLoginMode = 'form' | 'redirect' | 'custom-ui';
```

- **form** — a static form is used for SSR; a dynamic form returned by `begin` wins. Ordinary
  credentials can go straight to `complete(values)`. When steps are needed, `form.actions`
  declares `key`/`label`/`fieldIds`/`availableAt`, the UI calls `invoke`, and displays the next
  form or challenge plus a safe notice returned by the adapter. The adapter controls the action
  list, cooldowns and provider steps; the SDK does not interpret action names, and the server
  enforces `availableAt`.
- **redirect** — the provider's real authorization URL with OIDC `code`/`state` + PKCE. The
  platform callback verifies and sets the cookie. Standard IdPs never implement a private proof
  protocol.
- **custom-ui** — `ui.componentKey` loads a component registered in deployment code. The component
  calls a transaction-scoped bridge and hands a completion ticket to `onReady`; it shares no
  field or step contract with the other modes.

`FormSchema` OTP fields, QR display, `Challenge` and polling remain optional description tools.
They do not imply that any scanned-code provider exists.

## 3. Registering a custom UI

```tsx
import { AuthProvider, AuthPanel, createLoginUiRegistry } from '@mosaic-base/auth-ui';
import { SupplierLogin } from './supplier/react';

const loginUi = createLoginUiRegistry();
loginUi.register('supplier.login', SupplierLogin);

<AuthProvider client={client} realmKey="default-client" loginUi={loginUi}>
  <AuthPanel />
</AuthProvider>
```

Component props:

```ts
interface ProviderLoginProps {
  method: AuthMethod;
  context: { transactionId: string; mode: 'custom-ui' };
  bridge: {
    invoke(action: string, values?: Record<string, unknown>): Promise<AuthResult<AuthAdapterResponse>>;
  };
  onReady(completionTicket: string): Promise<AuthResult<{ user: AuthUser }>>;
  onCancel(): Promise<AuthResult<{ cancelled: true }>>;
}
```

The registry accepts local components and `React.lazy`. Duplicate registration under the same key
and URL-supplied keys are rejected. SSR shows the visible entries; once the user picks a
`custom-ui` method the client fetches the transaction and then loads the component. A component
that is not installed is reported as unavailable — the panel never silently switches Connection.
Web and future native targets register their own components; there is no `auth-next` /
`auth-native` in this release. Logo, appearance, custom content areas and cancellation behaviour
are covered in [Auth UI presentation](AUTH_UI_PRESENTATION.md).

`CustomLogin` only manages the transaction lifecycle; it does not orchestrate provider steps.
Callbacks invalidated by a mode switch or unmount are ignored, and an action that returns while a
newer transaction is pending cancels the stale one again. The picker is disabled once final
completion starts. When a cancel attempt is rejected by the concurrency lock, the UI does not
claim the server cancelled anything.

## 4. Server actions and the completion hand-off

```text
begin → adapter component / default form
  → invoke(action, values) → the adapter's own steps
  → Driver returns a verified identity
  → Core returns a short-lived completionTicket
  → finish → source re-verification and identity admission → RCAM → platform cookie session
  → SDK reads the trusted session → SIGNED_IN
```

Runtime endpoints (Core serves them under the `/api` global prefix):

| Endpoint | Input / result |
| --- | --- |
| `POST /api/auth/realms/:realmKey/begin` | Fixed `connectionKey`; returns the three modes, public description and the initiating `transactionToken` |
| `POST /api/auth/transactions/:transactionId/actions/:action` | `transactionToken` + opaque values; returns safe `data`, an optional form/challenge, or a completion ticket |
| `POST /api/auth/transactions/:transactionId/complete` | Form `values`, or `transactionToken` + `completionTicket`; returns only the platform user or a pending-verification state, never a token |
| `POST /api/auth/transactions/:transactionId/cancel` | `transactionToken`; atomically invalidates the transaction and any pending ticket |
| `GET /api/auth/transactions/:transactionId/status` | Optional challenge progress — a `confirmed` state never creates a session |

`SDK.begin` never passes `transactionToken` to a component; it stays in an instance-private map.
`invoke`/`finish`/`cancel` attach the owner token automatically, so another SDK instance cannot
redeem it. User state, SSR initial data and subscription events never contain the owner, tickets
or input values.

A driver may implement `invoke(connection, transaction, action, values)` and return safe `data`,
an optional form/challenge, private state, or a verified identity. Core stores the private state
as `adapterState` and keeps the identity in a private cache; only the completion ticket goes back
to the client. A pure `custom-ui`/action-form driver does not have to fake a `complete` —
traditional form/redirect drivers keep verifying real proofs in `complete`.

## 5. Security and lifecycle

- Realm, Domain, Connection, binding version and config fingerprint are fixed at `begin`. Input
  cannot select a driver, issuer, JWKS or an alternative login path.
- Actions are limited to the deployed driver's authentication capabilities. In `form` mode the
  current `actions` and `fieldIds` are validated server-side; in `custom-ui` the action semantics
  belong to the adapter.
- The `begin` owner token is 32 random bytes. A completion ticket is bound to its transaction,
  only a digest is stored, and it lives at most 60 seconds and never longer than the transaction.
- Actions, completion and cancellation share one atomic lock. At most 60 actions per transaction;
  JSON payloads are bounded in size, depth and structure. Expiry, a wrong owner, cross-transaction
  use, replay, a disabled source or a configuration change all refuse to issue a session.
- `data` never carries passwords, provider tokens, cookies or user proofs. Logs and the CLI mask
  opaque values/inputs, owners and tickets. Credentials stay in the component's local input and
  in server-side verification calls.
- Front-end notifications, user ids and success flags cannot establish a platform session; SDK
  success events are always derived from a session query.
- Admission rules for canonical identity, trusted email and trusted phone stay under platform
  control. A custom UI gains no extra trust.

## 6. Example and verification

The runnable example lives in `examples/auth-provider-custom-ui` and ships both a server verifier
factory and a React UI. The example verifier must be injected by deployment code — a front-end
user claim is never treated as a verification result. The Portal page `/examples/auth-custom-ui`
registers that UI locally and still reads the real Realm method catalog; a `custom-ui` fixture
method is injected only in tests and never becomes a production login path.

Commands (from the repository root):

```sh
pnpm --filter @mosaic-base/auth-provider-contract test
pnpm --filter @mosaic-base/auth-sdk test
pnpm --filter @mosaic-base/auth-ui build
pnpm --filter @mosaic-base/core run test --testPathPattern='auth-provider|auth-form.http|provider-runtime.fixture|provider-inspection|provider-onboarding|provider-management|supabase-password|local-password.provider|log-sanitize'
node --test packages/optimus-cli/test/cli.test.mjs
node scripts/auth-form-ui-e2e.mjs
node scripts/auth-login-modes-ui-e2e.mjs
node scripts/auth-form-ssr-check.mjs
```

Browser acceptance for custom UI uses explicitly labelled API fixtures; the HTTP/SQLite suites use
real controllers, the atomic state store, RCAM, cookie sessions and test providers; a live dev
email form check reads the real public API. These evidence classes do not substitute for each
other, and none of them is a real external-provider integration test. Real SMS delivery and real
cloud authorization are accepted separately per provider — see the
[acceptance guide (Chinese)](AUTH_ACCEPTANCE.md).
