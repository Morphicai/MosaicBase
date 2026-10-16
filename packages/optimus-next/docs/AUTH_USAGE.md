# Portal authentication

The Portal consumes `@mosaic-base/auth-ui` for the sign-in panel and `@mosaic-base/auth-sdk` for request-scoped server reads. Methods come from `GET /auth/realms/:realmKey/public-config` and use form, redirect or custom-ui. Input methods appear in top tabs and redirects as icons below; metadata comes from adapters.

```ts
import { createBrowserAuthClient } from '@mosaic-base/auth-sdk';

const auth = createBrowserAuthClient({ apiBaseUrl: '/api', realmKey: 'default-client' });
const config = await auth.getConfig();
const session = await auth.getUser();
```

The browser holds no platform or Google token. The platform sets HttpOnly Cookies, and the Next `/api` proxy passes through `Set-Cookie`. Protected Server Components create a new server Auth client for each request, forward that request's Cookie, and use `cache: 'no-store'`. The writable Next Proxy refreshes expired access Cookies before SSR when a refresh Cookie is present. A session service outage stays distinct from an anonymous user.

`/auth` renders the shared panel. The Header opens a native dialog with that same `AuthPanel`; the dialog owns presentation, close behavior and return navigation. Escape and the close button dismiss it. Published paths remain independently selectable by connectionKey, including multiple paths with the same slug. Custom components are registered in deployment code and start only after activation. `/auth/callback` verifies the platform session after supplier authentication. `auth_link=required` opens the pending-link prompt, with the opaque link ID kept in an HttpOnly Cookie. `/profile` verifies the platform session server-side with the same request Cookie. See [current UI](../../../docs/AUTH_UI_PRESENTATION.md) and [login protocol](../../../docs/AUTH_LOGIN_MODES_DESIGN.md).

The demo application's profile resource is restricted to `default-client` and its identity domain. A valid session from another project is still refused by that business resource; other applications use their own declared resource policy and the Auth SDK's verified session. Authentication does not grant access to another application's profile data.

Browser return intent is a local path. Both the login page and callback use `safeReturnPath`, rejecting external URLs, protocol-relative hosts, backslashes and control characters. The Portal uses Next's [`skipProxyUrlNormalize`](https://nextjs.org/docs/app/api-reference/file-conventions/proxy#advanced-proxy-flags) to preserve the original request origin for redirects; loopback IPs must not silently become `localhost` and lose their Cookie scope. Keep the actual public origin, fixed provider callback and application completion URL distinct.

SDK session operations are `getUser()`, `refreshSession()`, `signOut()` and `getConfig()`; configuration reads use the public project API. A supplier's own Cookie is not a platform session and must remain on the supplier origin.
