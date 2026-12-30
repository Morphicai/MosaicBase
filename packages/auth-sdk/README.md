# @mosaic-base/auth-sdk

Examples use the Mosaic generation. For a host that also runs against a legacy projection, use `officialCapability(bootstrap, id)` for host option keys and `getOfficialSdk(shell, bootstrap, id)` to request a capability.

Framework-neutral client for the platform's Auth API. Construct one client for each browser application or server request. Its core imports no React, Next, React Native or Provider SDK.

Use the current workspace/build artifacts described in the [SDK guide](../../docs/SDK.md); a public registry release is not assumed. Portal's `/docs/api/auth` contains current bilingual browser, server and React integration examples.

The selected Auth MF exposes `createSdk` at `./sdk` in separate browser/Node manifests. Build with `pnpm --filter @mosaic-base/auth-sdk build:mf`; factories reuse AuthClient/ServerAuthClient and require injected `mosaic.http` plus `capabilityOptions['mosaic.auth'].realmKey`. No Auth implementation is bundled into AuthUI. The independent default site uses the selected MF instances in SSR, browser AuthUI and the Portal writable response boundary.

```ts
import type { AuthClient } from '@mosaic-base/auth-sdk';
const auth = await shell.getSdk('mosaic.auth') as AuthClient;
const result = await auth.signInWithPassword({
  connectionKey: selected.connectionKey,
  identifier: { kind: 'username', value: username },
  password,
});
if (result.error) throw new Error(result.error.message);
```

The host explicitly supplies `httpPolicies['mosaic.auth']`: browser uses `credentials: 'same-origin'`; Node uses only this incoming request's Cookie header. Public capabilities retain their own policy and forward no credentials. The HTTP bridge unwraps platform envelopes, preserves failures and never retries a write. Node's selected SDK is read-only (`getConfig`, `getUser`, `dispose`). See the [real consumer](../../examples/shell-consumer/README.md).

Use `userId` as the stable identifier on a verified session. Profile fields such as `username`
are optional and should only be used for display, with a fallback. Signing in with a username
does not guarantee that the public profile returns it.

Read `getConfig().data.methods` and call `begin({ connectionKey: selected.connectionKey })` to choose an exact published path. The returned `mode` tells the host whether to render a default form, redirect, or locally installed custom UI. Method kinds are adapter-defined display labels. The core flow uses `mode` (`form`, `redirect`, or `custom-ui`) and does not branch on provider names. An optional kind filter may select the first matching method, but it is not required when selecting by ID. The host navigates to `authorizationUrl`. After the fixed backend callback, call `getUser()` to verify the platform session. Password sign-in and registration likewise accept an optional `connectionKey`; omitting it selects the first available password method.

If a new Provider path requires the existing account's independent proof, the API returns `error.code === 'link_required'` and sets a short-lived HttpOnly pending-link Cookie. Call `getPendingLink()`, sign in to the existing account again, then call `completePendingLink()`. A refresh token does not count as new authentication. No upstream token or candidate account details enter the SDK state.

Account settings can call `listIdentifiers()`, `beginIdentifierClaim({ kind, value })`, `confirmIdentifierClaim({ claimId, code, replaceIdentifierId? })`, `unbindIdentifier(id)` and `openIdentifierDispute({ kind, value })`. The list returns masked values; new email/phone bindings require a configured delivery channel, and unbinding or replacement also requires recent account authentication and notification readiness. These methods depend only on the platform Auth API and can be used from future non-browser transports.

`onAuthStateChange(listener)` immediately sends an `INITIALIZED` snapshot and returns an unsubscribe function. Browser instances broadcast only invalidation signals across tabs; each signal starts a fresh platform session read. Responses from reads started before that signal cannot update the client state. Concurrent reads after the signal share the fresh request. Network failures set `unavailable` without falsely reporting sign-out; a signal alone does not determine whether the user is signed in.

Server rendering creates one Shell/Auth SDK per incoming request and disposes it after reading. Its Node MF also exports `renewServerSession({apiBaseUrl, requestHeaders, fetch?})` for a writable response boundary. The host forwards every returned `setCookies` header to the browser and passes returned `requestHeaders` to the same SSR request. A Server Component only reads; it cannot perform renewal without that response handoff. No user headers, cookies or completed SDKs enter shared configuration or public data.

The browser MF exports `createAuthShellHost({realmKey, authCapability, start, onReady, onPending, onError})`. `authCapability` is the native ID from the pinned projection. `start(subject)` creates a Shell with that explicit realm/user storage subject; the adapter verifies the selected Auth SDK and subscribes to its real state. A confirmed identity change retires the old Shell, clears that application's old user cache and creates a fresh instance. `restart()` preserves same-user caches; `dispose()` ends ownership/subscriptions. Public preferences survive. `unavailable` hides private UI and reports failure without asserting sign-out or clearing that user's data. Focus/invalidation can recover through backend verification. The implementation remains an Auth adapter, not a Shell authentication policy.

Retired clients reject requests and ignore late results. Their state/config accessors reject after disposal. Cross-tab messages carry only invalidation, never user identity or credentials.

## Site session restoration

On an approved portal site, call `await auth.restoreSession()` in the browser to reuse an existing same-site center session. The SDK checks the local session first and updates the usual auth state when the site establishes a session. The address bar stays on the current page. `getUser()` reads the local session only.

Set `restoreSiteSession` on Site Kit's `SiteRuntime` to enable the same behavior at startup. Custom apps can call it before a protected action. If the action requires sign-in and the result has no user, let the user invoke `auth.signInAtSite(returnTo)`. Pass a local path supported by the site's approved mount. This starts the standard OIDC flow, including for sites on different registrable domains.

Site logout stops background restoration until interactive sign-in succeeds. The target site's own session determines access to protected requests. Initial server rendering can precede browser restoration.


## Adapter forms and challenge progress

`begin({ connectionKey, operation: 'signUp' })` forwards the operation into the API transaction. Use it only when the published form declares that operation. Complete input through `complete({ transactionId, values })`; field IDs belong to the adapter. `signInWithPassword` and `register` map schema identifier/password semantics; custom fields use the generic methods. Schema registration may return `user: null, verificationRequired: true`, which does not authenticate or emit SIGNED_IN.

`await subscribeChallenge(transactionId, listener, { onError })` returns a cancellation function. Cancel when switching methods or unmounting; `dispose()` cancels all subscriptions. Status only describes progress. For display-only QR/device approval, complete with empty values after confirmed; the server independently verifies proof and sets this client's platform cookies. OTP completes with its adapter-owned input fields. Keep the private transaction ID separate from any public QR payload.

The real supplier password flow and the generic OTP/QR test-adapter flows have separate evidence. See [requirements and acceptance](../../docs/history/auth/designs/AUTH_FORM_SCHEMA_REQUIREMENTS.md).


## Supplier-owned UI handoff

A custom-ui method declares `ui.componentKey`; `begin` returns its safe descriptor and keeps the initiator token private to this client instance. Components use a scoped bridge to call `invoke({transactionId, action, values})`, then pass `completionTicket` to `finish`. The backend rechecks source/context, consumes the ticket, admits the identity and issues platform cookies. `finish` reads the verified platform Session before emitting SIGNED_IN; supplier JSON users and success flags are not authoritative. `cancel(transactionId)` invalidates the transaction. `dispose` clears private ownership state.

Form actions use the same invoke/finish handoff and can return another form. The SDK does not manage forms or supplier step order. Full integration: [technical design](../../docs/AUTH_LOGIN_MODES_DESIGN.md).
