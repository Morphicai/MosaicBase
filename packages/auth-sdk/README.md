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

Read `getConfig().data.methods` and call `beginRedirect({ connectionKey: selected.connectionKey })` to choose an exact published path. Method kinds are adapter-defined strings. An optional `kind` filter, such as `beginRedirect({ kind: 'google' })`, selects the first available matching redirect; it is not required when selecting by ID. The host navigates to `authorizationUrl`. After the fixed backend callback, call `getUser()` to verify the platform session. Password sign-in and registration likewise accept an optional `connectionKey`; omitting it selects the first available password method.

If a new Provider path requires the existing account's independent proof, the API returns `error.code === 'link_required'` and sets a short-lived HttpOnly pending-link Cookie. Call `getPendingLink()`, sign in to the existing account again, then call `completePendingLink()`. A refresh token does not count as new authentication. No upstream token or candidate account details enter the SDK state.

Account settings can call `listIdentifiers()`, `beginIdentifierClaim({ kind, value })`, `confirmIdentifierClaim({ claimId, code, replaceIdentifierId? })`, `unbindIdentifier(id)` and `openIdentifierDispute({ kind, value })`. The list returns masked values; new email/phone bindings require a configured delivery channel, and unbinding or replacement also requires recent account authentication and notification readiness. These methods depend only on the platform Auth API and can be used from future non-browser transports.

`onAuthStateChange(listener)` immediately sends an `INITIALIZED` snapshot and returns an unsubscribe function. Browser instances broadcast only invalidation signals across tabs; each signal starts a fresh platform session read. Responses from reads started before that signal cannot update the client state. Concurrent reads after the signal share the fresh request. Network failures set `unavailable` without falsely reporting sign-out; a signal alone does not determine whether the user is signed in.

Server rendering uses `createServerAuthClient({ apiBaseUrl, realmKey, requestHeaders, fetch })` once per incoming request. This read-only client forwards only that request's Cookie and uses `no-store`; the host handles Cookie refresh in a writable response boundary.
