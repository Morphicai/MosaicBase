# Commerce Server SDK

Business services use this SDK to operate the Mosaic transaction engine through the Internal Gateway. Use `@mosaic-base/commerce-web-sdk` for buyer operations.

## Self-managed catalog flow

```ts
import { MosaicServiceClient } from "@mosaic-base/server-sdk";
import { CommerceServiceSdk } from "@mosaic-base/commerce-server-sdk";

const commerce = new CommerceServiceSdk(
    new MosaicServiceClient({ gatewayUrl, sdk: serviceIdentity }),
    "dental-shop",
);

const draft = await commerce.prepareTransaction({
    requestId: purchaseIntentId,
    userId: authenticatedBuyer.userId,
    connectionId: "mock-dental",
    productCode: "dental-cleaning",
    name: "Dental cleaning voucher",
    pricing: { source: "mosaic", amountMinor: 700, currency: "USD" },
    orderExtensions: {
        dental: { version: 1, data: { visits: 1, clinicRef: "west" }, buyerFields: ["visits"] },
    },
});
```

Derive the buyer from the business application's authenticated session. Return the draft reference to the browser. Call `buyerSdk.getTransaction(draft.quoteId)` to display the terms, then call `confirmTransaction(draft.quoteId)` after the buyer confirms. Pass the returned order number to `startPayment` and use the checkout action when one is returned. A draft expires after five minutes. Use the same request ID for retries of an unchanged request and a new ID when requesting a replacement quote.

The business service must be bound to the app in Commerce. Grant only the operations it needs.

| Grant | Operations |
| --- | --- |
| `commerce:transaction:prepare` | Prepare once-only purchase drafts |
| `commerce:transaction:price` | Submit prices set by the business |
| `order:verify` | Read orders, payments, extension fields, and handoff streams |
| `commerce:product-extensions:write` | Update the calling service namespace on a managed catalog product |
| `commerce:fulfillment:report` | Report a fulfillment receipt for an assigned order |
| `commerce:refund:request` | Request a refund on an assigned original order |

Read `listFulfillments` and `listRefundChanges` with independent cursors. Use the order number for once-only fulfillment deduplication and the refund ID for refund handling. Save a page's cursor after applying its tasks. Keep the service identity on the backend.

The runnable consumer uses SQLite to persist independent cursors, order and refund facts, and receipts that still need reporting. It includes replay and refund-before-fulfillment tests. [Standalone handoff example](../../examples/commerce-business-demo/README.md#standalone-handoff-consumer)

Use `writeProductExtension(productCode, serviceKey, extension)` for managed catalog writes. The server validates that the namespace matches the authenticated service. Product fields in other namespaces are retained.

When a refund remains requested or unknown, call `recoverRefund(orderNo, refundId)` with the original refund ID. Commerce queries the original connection before any supported idempotent resubmission.

Commerce rechecks the issuing service's current transaction and pricing grants at confirmation and checkout. A revoked service leaves already paid orders available for authorized reconciliation.

## Hosted checkout

A service that prepared the draft can hand confirmation to the approved checkout page. The application can use this entry without a Shop.

```ts
const link = await commerce.createCheckout(draft.quoteId);
return { checkoutUrl: link.url };
```

Redirect the authenticated buyer to this URL. The draft stays bound to the original service, buyer and quoted terms. Once reserved for checkout, confirm the draft only on that page. The service can retry with the same quote ID to recover the link. On return, call `commerce.getOrder(orderNo)` and verify the buyer, accepted quote and payment status against the stored purchase intent. [Configuration and site grants](../order-service/README.md#unified-checkout-for-one-time-purchases)
