# @mosaic-base/auth-ui

React sign-in UI built on a Realm's public configuration, supporting `form`, `redirect` and `custom-ui` registered by deployment code.

Where the workspace build comes from and how the SDKs divide the work is in the [SDK entry point](../../docs/SDK.md); do not assume a matching version is published to public npm. Portal's `/docs/api/auth` carries the current Chinese and English examples together with the request-scoped server boundary.

```tsx
import { AuthProvider, AuthPanel } from '@mosaic-base/auth-ui';

// client comes from the application's selected Auth MF.
<AuthProvider realmKey="default-client" client={client}>
  <AuthPanel appearance={{ theme: 'system', variant: 'card' }} />
</AuthProvider>
```

- Brand icons resolve by slug, with adapter logos, a fallback when loading fails and an application `renderMethodIcon` override.
- Login methods appear as tabs on top — forms above, redirect methods as icon-only buttons below — with keyboard switching and narrow-screen support.
- `appearance` covers `light`/`dark`/`system`, `card`/`embedded` and a limited set of CSS theme variables.
- A custom React component owns its steps; Auth UI keeps control of selection, loading, back navigation, error fallback and the trusted session hand-off.
- `AuthProvider` must receive `client` explicitly (it may be `null` during SSR/bootstrap); it never creates a default SDK instance, and the host owns disposal.
- SSR does not create custom authentication transactions, and the SDK does not depend on React or the browser.

Put AuthPanel inside an application-owned dialog when you need in-page sign-in. The
[deployed blog example](../../examples/deploy-platform-blog/README.md#review-reader-comments)
uses the public Shell bootstrap and the SDK-selected Auth client with same-origin credentials.
The application owns opening, focus, closing, and refresh of its business UI after session verification.

The full contract, examples and acceptance are in [presentation and customization](../../docs/AUTH_UI_PRESENTATION.md) and [the three login modes](../../docs/AUTH_LOGIN_MODES_DESIGN.md).

Verify with:

```sh
pnpm --filter @mosaic-base/auth-ui build
pnpm --filter @mosaic-base/auth-ui test
```
