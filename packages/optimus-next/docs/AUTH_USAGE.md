# Portal authentication

The Portal consumes `@optimus/auth-ui` for the sign-in panel and `@optimus/auth-sdk` for request-scoped server reads. Login methods are discovered from `GET /auth/realms/:realmKey/public-config`; only returned Google and password connections are displayed.

```ts
import { createBrowserAuthClient } from '@optimus/auth-sdk';

const auth = createBrowserAuthClient({ apiBaseUrl: '/api', realmKey: 'default-client' });
const config = await auth.getConfig();
const session = await auth.getUser();
```

The browser holds no platform or Google token. The platform sets HttpOnly Cookies, and the Next `/api` proxy passes through `Set-Cookie`. Protected Server Components create a new server Auth client for each request, forward that request's Cookie, and use `cache: 'no-store'`. The writable Next Proxy refreshes expired access Cookies before SSR when a refresh Cookie is present. A session service outage stays distinct from an anonymous user.

`/auth` renders the shared panel. The Header opens a native dialog containing that same `AuthPanel` for sign-in or registration; the dialog only owns presentation, close behavior, and return navigation. Escape and the close button dismiss it. The panel renders every ready Google Connection and lets users choose among multiple password Connections. `/auth/callback` verifies the new platform session after a normal Google redirect. If the callback returns `auth_link=required`, it opens `/auth` with the pending-link prompt; the opaque link ID remains in an HttpOnly Cookie. The user signs in to the existing account again before completing the link. `/profile` checks the platform session on the server and fetches Profile View with the same request Cookie.
