# Commerce buyer SDK

Examples use the Mosaic generation. For a host that also runs against a legacy projection, use `officialCapability(bootstrap, id)` for host option keys and `getOfficialSdk(shell, bootstrap, id)` to request a capability.

Use the Browser MF capability on a Mosaic page hosted on its configured Commerce origin. Give the Shell the Commerce app key and the existing buyer cookie policy.

```ts
import type { CommerceBuyerSdk } from "@mosaic-base/commerce-web-sdk";

const shop: CommerceBuyerSdk = await shell.getSdk("mosaic.commerce.buyer");
const products = await shop.listProducts();
```

Set `capabilityOptions["mosaic.commerce.buyer"] = { appKey }` and `httpPolicies["mosaic.commerce.buyer"] = { credentials: "same-origin" }` on the host. Configure `contractMajors["mosaic.commerce.buyer"] = 1`. The same Shell can load the platform's `mosaic.auth`. Start a new buyer SDK scope when the authenticated buyer, realm, or application changes. Disposing the scope aborts in-flight work.

## Unified CheckoutFlow (v2, recommended for one-time purchases)

All new one-time purchases should run directly through the headless `CheckoutFlow` on `/api/commerce/v2/apps/{appKey}/checkouts`. The core flow has no DOM, React, Shop, or supplier dependency.

```ts
import type { CommerceBuyerSdk } from "@mosaic-base/commerce-web-sdk";
import { createCheckoutBrowserAdapter } from "@mosaic-base/commerce-web-sdk/browser";

const flow = await shop.checkout({ kind: "product", productCode: "pro-pass", requestId });
const unsubscribe = flow.subscribe(state => render(state));
const quote = await flow.quote({ bindingId, currency: "USD" });
// After displaying the authoritative total and tax to the buyer:
await flow.confirm(quote.quoteId);
const adapter = createCheckoutBrowserAdapter({
    origin: location.origin,
    bootstrap,
    loader,
    container,
    handoffMode: "popup",
    onManualMock: api => renderMockControls(api),
});
await flow.pay({ host: adapter, preference: "auto" });
// On reload or after closing the window:
const resumed = await shop.resumeCheckout(flow.checkoutId);
await resumed.refresh();
```

- Pass `bootstrap` and `loader` (from `@mosaic-base/shell/bootstrap`) to `createCheckoutBrowserAdapter` when supporting Browser MF payment providers (`browser-mf` actions).
- Pass `onManualMock` to render custom completion/cancellation controls for isolated manual Mock payments.
- Use `flow.handoff()` to explicitly move a checkout to the primary hosted page before or after confirmation. If the browser blocks a popup (`state.handoffBlockedUrl`), call `flow.continueHandoffInCurrentTab()` to navigate to the exact same validated link in the current tab without recreating the checkout.
- Use `createCheckoutStorage(sessionStorage, { appKey, realmKey, userId })` to store only the scoped recovery identifiers (`checkoutId`, `productCode`, `requestId`) without caching billing data or payment actions.
- Dispose the flow (`flow.dispose()`) or abort the buyer session signal on account/app switches to stop polling, detach components, and clear private view state.
- Legacy v1 one-time entrypoints (`createCheckout`, v1 direct `quote` + `createOrder` for one-time products) can be disabled per application via `legacyOneTimeEnabled: false` while keeping in-flight recovery, order reads, and subscriptions unaffected.
- See `examples/custom-checkout-page.ts` for a complete custom checkout page built exclusively on `@mosaic-base/commerce-web-sdk` and `@mosaic-base/commerce-web-sdk/browser` without React, default UI panels, or provider packages. [Configuration and site grants](../order-service/README.md#unified-checkout-for-one-time-purchases)

## Subscriptions and legacy v1 endpoints

Pass the selected binding and any required billing fields to `quote`. After the buyer accepts that quote, create an order with `{ quoteId, requestId }`. Preserve those two IDs across a lost response. Read an existing order with `getOrder(orderNo)`. Use `startPayment(orderNo)` to begin or resume payment. Pass the failed payment ID as the second argument only for an explicit retry. A payment session exposes a public order view and an optional checkout action through `canOpen` and `open`.

Use `browserCheckoutHost` from `@mosaic-base/commerce-web-sdk/browser` to execute approved supplier checkout MF with the host's registry snapshot and loader. Its return callback is a cue to read the original order. The checkout itself uses the existing on-page buyer session. Keep a direct route to the original order for redirect returns and page reloads.

Inspect `CommerceError.code` to handle session expiry, a changed quote, a disabled channel or temporary errors. Keep localized error messages in the consuming app. Buyer projections preserve server amounts, billing periods and payment/fulfillment status for display.

Use the product's `billingInterval` to label recurring amounts per month, quarter, or year. For an existing order, display the interval from its product snapshot and the actual billing dates from its linked period.

A channel can include `displayPrice` from the supplier catalog. Use it to show the base amount while browsing. A supplier-priced channel still has `price: null` and uses the existing billing details and quote flow to confirm the payable total.

Use `listSubscriptionGroups()` to discover sellable subscription groups. Pass an optional group key to `listProducts(group)` or `listSubscriptions(group)`. The latter uses the current buyer session and includes historical subscriptions in that group.

## Hosted checkout

For unified v2 flows, call `flow.handoff()` (or pass `preference: "hosted"` to `flow.pay()`) to move an unconfirmed or payable checkout to the primary hosted page under the same `checkoutId`. Legacy v1 callers using `shop.createCheckout({ productCode, requestId })` remain supported until disabled per application via `legacyOneTimeEnabled: false`. [Configuration and site grants](../order-service/README.md#unified-checkout-for-one-time-purchases)
