# Portal authentication

The Portal consumes `@optimus/auth-ui` for the sign-in panel and `@optimus/auth-sdk` for request-scoped server reads. Methods come from `GET /auth/realms/:realmKey/public-config` and use form, redirect or custom-ui. Input methods appear in top tabs and redirects as icons below; metadata comes from adapters.

```ts
import { createBrowserAuthClient } from '@optimus/auth-sdk';

const auth = createBrowserAuthClient({ apiBaseUrl: '/api', realmKey: 'default-client' });
const config = await auth.getConfig();
const session = await auth.getUser();
```

The browser holds no platform or Google token. The platform sets HttpOnly Cookies, and the Next `/api` proxy passes through `Set-Cookie`. Protected Server Components create a new server Auth client for each request, forward that request's Cookie, and use `cache: 'no-store'`. The writable Next Proxy refreshes expired access Cookies before SSR when a refresh Cookie is present. A session service outage stays distinct from an anonymous user.

`/auth` renders the shared panel. The Header opens a native dialog with that same `AuthPanel`; the dialog owns presentation, close behavior and return navigation. Escape and the close button dismiss it. Published paths remain independently selectable by connectionKey, including multiple paths with the same slug. Custom components are registered in deployment code and start only after activation. `/auth/callback` verifies the platform session after supplier authentication. `auth_link=required` opens the pending-link prompt, with the opaque link ID kept in an HttpOnly Cookie. `/profile` verifies the platform session server-side with the same request Cookie. See [current UI](../../../docs/AUTH_UI_PRESENTATION.md) and [login protocol](../../../docs/AUTH_LOGIN_MODES_DESIGN.md).
