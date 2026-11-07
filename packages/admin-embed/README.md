# Admin embed SDK

The Mosaic Base admin console loads embedded management applications at `/embed/{key}`; both the management page and the management API are same-origin under `/admin/{scope}/`. The package name and the `optimus:*` protocol strings follow the current runtime contract (the naming migration is tracked in [technical identifiers](../../docs/NAMING.md)).

Build sources and the division of labor between SDKs are in the [SDK entry point](../../docs/SDK.md). Portal's `/docs/sdk/server` carries the current Chinese and English integration examples. This protocol is never used as a customer-side Zone identity protocol.

## In a sub-application

```js
const context = await OptimusAdminEmbed.init({
  baseOrigin: new URL(document.baseURI).origin,
  timeoutMs: 10000,
});

const apiUrl = new URL("api/records", document.baseURI);
const response = await fetch(apiUrl, {
  headers: { Authorization: "Bearer " + context.token },
});

const stop = OptimusAdminEmbed.onContextChange(({ locale, theme }) => {
  document.documentElement.lang = locale;
  document.documentElement.dataset.theme = theme;
});
// Call this when renewal is needed; a failure must abort the protected operation.
const token = await OptimusAdminEmbed.requestToken();
// Call stop() when uninstalling the consumer callback.
```

The module exports `init`, `requestToken`, `onTokenRefresh`, `getContext` and `onContextChange`. Never put a token in a URL, in persistent browser storage or in a log. `perms` exists for page display only — the backend must still authorize every business operation.

## Identity and protocol

The host issues a 120-second identity only after the logged-in main session and the catalog entry authorize it. The delegation binds to the catalog owner, the actual target `serviceKey` and the scope, and platform management APIs reject it. The sub-application backend introspects through server-sdk, pins its own service key as the admin audience and is granted `auth:introspect` for that service. Access is rejected when the catalog entry is disabled, the user is disabled or the current permissions no longer match; an introspection cache can delay permission changes, so set `cacheTtlMs: 0` when a check must be immediate.

Both sides verify the concrete window `source` and `origin`. The sub-application sends `optimus:ready` and the host answers with a version-1 `optimus:handshake`; the host uses `optimus:host-ready` to settle listener installation order. The host renews automatically before expiry, and a sub-application may also renew proactively with `optimus:refresh-token` → `optimus:token`. Identity failures return `optimus:error`. When the host's language or theme changes it sends `optimus:context`, which consumers subscribe to with `onContextChange`.

First-party pages run under same-origin trust. Second- and third-party iframes use a sandbox without `allow-same-origin`: the parent fetches the authenticated HTML and loads it through `srcDoc`, resolving relative assets against the base URL. The child window has an opaque origin, so the host only accepts messages from the registered iframe window's null origin and uses `*` when addressing that specific window. Third-party sub-applications should reach APIs through relative Gateway URLs with a Bearer token and must not rely on cookies, browser persistence or the parent page's DOM.

The proxy strips platform cookies and the sub-service's `Set-Cookie`, and rejects cross-scope, expired, forged and non-delegated identities. Anonymous static assets receive no identity. The response CSP keeps second- and third-party HTML/SVG isolated, so opening an admin page directly cannot borrow the platform session through it.

The short-lived delegation is bound to the administrator's parent session: renewal keeps the parent `sid`, and once that session signs out, signs out everywhere or changes its credential version, Core's introspection rejects the old delegation. A restricted recovery session cannot issue delegations. Sub-applications keep introspecting through the SDK instead of parsing the main identity or accepting platform cookies themselves, and cache freshness is bounded by the SDK TTL — see [admin sessions](../../docs/ADMIN_LOGIN.md).

The Mosaic host caps initial identity, HTML and refresh requests at 15 seconds with retries; on failure it shows the connection as unavailable rather than continuing to display a successful identity state. The host only accepts session descriptions for the registered Gateway root path and rejects internal or cross-origin URLs. A failed renewal notifies the SDK and stops re-sending the old identity; consumers must catch `requestToken()` rejections and show a retryable state. The SDK never swallows business errors on the application's behalf.

## Verify locally

A runnable standalone example is [mosaic-service](../../examples/mosaic-service/README.md), and the formal behavior is specified in the [embed protocol](../../openspec/specs/admin-embed-protocol/spec.md).

```sh
node --test packages/admin-embed/tests/*.test.cjs
MOSAIC_ACCEPTANCE_PHASE=embed MOSAIC_ACCEPTANCE_PRODUCTION=true mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs
```

The acceptance run uses a complete Core, an isolated SQLite database, a real example backend and the new admin console, and never writes to an existing development database.

Inside this repository, the UMD assets of the partner/order/marketing management pages are synced by `scripts/sync-admin-embed.mjs` before the service builds — do not maintain separate protocol implementations per service. The service catalog allows only two levels of grouping.
