# Commerce buyer SDK

Use the Browser MF capability on a Mosaic page hosted on its configured Commerce origin. Give the Shell the Commerce app key and the existing buyer cookie policy.

```ts
import type { CommerceBuyerSdk } from "@mosaic-base/commerce-web-sdk";

const shop: CommerceBuyerSdk = await shell.getSdk("commerce.buyer");
const products = await shop.listProducts();
```

Set `capabilityOptions["commerce.buyer"] = { appKey }` and `httpPolicies["commerce.buyer"] = { credentials: "same-origin" }` on the host. Configure `contractMajors["commerce.buyer"] = 1`. The same Shell can load the platform's `auth.client`. Start a new buyer SDK scope when the authenticated buyer, realm, or application changes. Disposing the scope aborts in-flight work.

Pass the selected binding and any required billing fields to `quote`. After the buyer accepts that quote, create an order with `{ quoteId, requestId }`. Preserve those two IDs across a lost response. Read an existing order with `getOrder(orderNo)`. Use `startPayment(orderNo)` to begin or resume payment. Pass the failed payment ID as the second argument only for an explicit retry. A payment session exposes a public order view and an optional checkout action through `canOpen` and `open`.

Use `browserCheckoutHost` from `@mosaic-base/commerce-web-sdk/browser` to execute approved supplier checkout MF with the host's registry snapshot and loader. Its return callback is a cue to read the original order. The checkout itself uses the existing on-page buyer session. Keep a direct route to the original order for redirect returns and page reloads.

Inspect `CommerceError.code` to handle session expiry, a changed quote, a disabled channel or temporary errors. Keep localized error messages in the consuming app. Buyer projections preserve server amounts, billing periods and payment/fulfillment status for display.

Use the product's `billingInterval` to label recurring amounts per month, quarter, or year. For an existing order, display the interval from its product snapshot and the actual billing dates from its linked period.

A channel can include `displayPrice` from the supplier catalog. Use it to show the base amount while browsing. A supplier-priced channel still has `price: null` and uses the existing billing details and quote flow to confirm the payable total.

Use `listSubscriptionGroups()` to discover sellable subscription groups. Pass an optional group key to `listProducts(group)` or `listSubscriptions(group)`. The latter uses the current buyer session and includes historical subscriptions in that group.
