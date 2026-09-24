# @optimus/client-sdk

Framework-neutral C-end SDK. Create an explicit client per application; the package neither
creates a global client at import time nor reads/writes platform tokens.

```ts
import { createOptimusClient } from "@optimus/client-sdk";

const client = createOptimusClient({
  apiBaseUrl: "https://platform.example/api",
  realmKey: "shop-web",
  appId: "shop-web",
});

client.auth.onStateChange((state) => render(state));
await client.auth.me();

const start = await client.auth.begin("supabase-main");
// Pass the one-time transaction to the selected bridge; platform session is HttpOnly Cookie.
```

Provider bridges are optional and receive pre-created provider clients. They never persist a
Supabase access token, WeChat AppSecret, `session_key`, or any Optimus platform token.

```ts
import { createSupabaseBridge, createWeChatMiniBridge } from "@optimus/client-sdk";

await createSupabaseBridge(client, existingSupabaseClient, "supabase-main").exchangeCurrentSession();
await createWeChatMiniBridge(client, "wechat-mini").completeLoginCode(wxLoginCode);
```

`logout()` only clears the cookie session and emits state. Routing is the host application's job.

## Auth0 / OIDC browser login

The platform administrator binds an Auth0 Connection to the application's Realm and configures a
fixed callback completion URL. The browser only chooses that pre-bound Connection key; it never
sends an issuer, JWKS URL, secret, or arbitrary return URL.

```ts
const login = await client.auth.begin("auth0-web");
if (login.kind !== "redirect" || !login.authorizationUrl) {
  throw new Error("Auth0 login is unavailable");
}
window.location.assign(login.authorizationUrl);
```

After the fixed callback returns to the host application, call `client.auth.me()` to restore UI
state from the platform HttpOnly Cookie. Do not parse Provider callback parameters or store
platform tokens in browser storage.

## Supabase email/password exchange

Create the Supabase client in the host application with its public Project URL and Publishable
Key, then inject it into the optional bridge. The bridge reads the current Supabase session only
long enough to exchange it for a platform Cookie session.

```ts
import { createClient } from "@supabase/supabase-js";
import { createOptimusClient, createSupabaseBridge } from "@optimus/client-sdk";

const client = createOptimusClient({ apiBaseUrl: "/api", realmKey: "shop-web" });
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);

const { error } = await supabase.auth.signInWithPassword({ email, password });
if (error) throw error;

const user = await createSupabaseBridge(client, supabase, "supabase-web").exchangeCurrentSession();
```

The platform Auth Connection must use the Project's fixed issuer/JWKS/audience and accepts no
Supabase signing secret. The Publishable Key is browser-visible by design; never expose a
`service_role`/Secret key.

## Host configuration checklist

1. A system administrator creates the Credential, Connection, Realm and binding in Auth Console.
2. The Realm completion URL is a fixed same-origin host callback such as `/auth/callback`.
3. The host retains a validated local return path in its own session storage before redirecting;
   it does not pass return URLs to the Provider.
4. The host calls `client.auth.me()` after any callback and uses `client.auth.logout()` for the
   platform session. The Supabase bridge's `logout()` also signs out the injected Supabase client.
