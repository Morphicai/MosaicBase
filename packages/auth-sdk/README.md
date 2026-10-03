# @optimus/auth-sdk

Framework-neutral client for the platform's Auth API. Construct one client for each browser application or server request. Its core imports no React, Next, React Native or Provider SDK.

```ts
import { createBrowserAuthClient } from '@optimus/auth-sdk';

const auth = createBrowserAuthClient({ apiBaseUrl: '/api', realmKey: 'default-client' });
const { data: config, error } = await auth.getConfig();
if (error) throw new Error(error.message);

const password = config.methods.find(method => method.kind === 'password');
if (password) {
  const result = await auth.signInWithPassword({
    identifier: { kind: 'username', value: 'sample_user' },
    password: 'secret',
  });
  if (result.error) throw new Error(result.error.message);
}
```

Read `getConfig().data.methods` and call `begin({ connectionKey: selected.connectionKey })` to choose an exact published path. The returned `interaction` tells the host whether to render a redirect, credential request, or challenge flow. Method kinds are adapter-defined display labels. The core flow uses `interaction` (`redirect`, `credential-request`, or `challenge`) and does not branch on provider names. An optional kind filter may select the first matching method, but it is not required when selecting by ID. The host navigates to `authorizationUrl`. After the fixed backend callback, call `getUser()` to verify the platform session. Password sign-in and registration likewise accept an optional `connectionKey`; omitting it selects the first available password method.

If a new Provider path requires the existing account's independent proof, the API returns `error.code === 'link_required'` and sets a short-lived HttpOnly pending-link Cookie. Call `getPendingLink()`, sign in to the existing account again, then call `completePendingLink()`. A refresh token does not count as new authentication. No upstream token or candidate account details enter the SDK state.

Account settings can call `listIdentifiers()`, `beginIdentifierClaim({ kind, value })`, `confirmIdentifierClaim({ claimId, code, replaceIdentifierId? })`, `unbindIdentifier(id)` and `openIdentifierDispute({ kind, value })`. The list returns masked values; new email/phone bindings require a configured delivery channel, and unbinding or replacement also requires recent account authentication and notification readiness. These methods depend only on the platform Auth API and can be used from future non-browser transports.

`onAuthStateChange(listener)` immediately sends an `INITIALIZED` snapshot and returns an unsubscribe function. Browser instances broadcast only invalidation signals across tabs; each signal starts a fresh platform session read. Responses from reads started before that signal cannot update the client state. Concurrent reads after the signal share the fresh request. Network failures set `unavailable` without falsely reporting sign-out; a signal alone does not determine whether the user is signed in.

Server rendering uses `createServerAuthClient({ apiBaseUrl, realmKey, requestHeaders, fetch })` once per incoming request. This read-only client forwards only that request's Cookie and uses `no-store`; the host handles Cookie refresh in a writable response boundary.


## Adapter forms and challenge progress

`begin({ connectionKey, operation: 'signUp' })` forwards the operation into the API transaction. Use it only when the published form declares that operation. Complete input through `complete({ transactionId, values })`; field IDs belong to the adapter. `signInWithPassword` and `register` map schema identifier/password semantics; custom fields use the generic methods. Schema registration may return `user: null, verificationRequired: true`, which does not authenticate or emit SIGNED_IN.

`await subscribeChallenge(transactionId, listener, { onError })` returns a cancellation function. Cancel when switching methods or unmounting; `dispose()` cancels all subscriptions. Status only describes progress. For display-only QR/device approval, complete with empty values after confirmed; the server independently verifies proof and sets this client's platform cookies. OTP completes with its adapter-owned input fields. Keep the private transaction ID separate from any public QR payload.

The real supplier password flow and the generic OTP/QR test-adapter flows have separate evidence. See [requirements and acceptance](../../docs/AUTH_FORM_SCHEMA_REQUIREMENTS.md).
