# Reference application authentication

The reference site receives `auth.client` from its selected browser/Node MF. AuthUI receives that explicit instance. Public content has its own anonymous HTTP policy; only the per-request Node Auth policy receives the incoming Cookie. The application never bundles a default Auth implementation or treats supplier JSON users as platform identity.

The browser host uses the selected Auth MF's `createAuthShellHost` adapter to verify the platform Session and subscribe to invalidation. A confirmed identity change disposes the old Shell/SDKs, clears only this application's old user cache and creates a new scope. Same-user renewal and public preferences survive. An unavailable capability hides private UI and offers recovery without declaring sign-out. Cross-tab messages carry only invalidation, then each tab rechecks Core.

`/auth` and the Header's dialog use the shared `AuthPanel`; the application owns dialog presentation and safe local return intent. `/auth/callback` verifies the platform session. `/profile` reads through the selected request-scoped Node SDK and updates from browser Auth state, including another tab's logout. It does not call partner/points or other deferred services. `default-client` is the default Realm; another application chooses its own Realm and retains its backend resource policy.

Portal performs renewal in its writable response boundary, forwarding every Set-Cookie and updating the same SSR request's Cookie. It does not replay a business write. Read-only Node SDKs never sign/refresh cookies inside a Server Component. A supplier cookie is not a platform session.

Return intent uses `safeReturnPath`; external origins, protocol-relative paths, backslashes and controls are rejected. The fixed Core callback, supplier origin and application completion page are separate. Current interfaces: [AuthSDK](../../auth-sdk/README.md), [AuthUI](../../auth-ui/README.md), [login protocol](../../../docs/AUTH_LOGIN_MODES_DESIGN.md). Full isolated site verification is described in the [application README](../README.md).
