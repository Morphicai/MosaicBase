# Commerce business catalog demo

Checkout examples for a dental voucher and campaign package. The demo owns its catalog and SQLite-backed fulfillment records. Commerce owns the order, Mock payment and refund evidence.

In the local Commerce preview, open `/api/commerce-demo/v1/shop` from the Portal origin. Sign in with a preview buyer account. Use `/shop` for the regular Commerce catalog.

The demo uses a dedicated service identity with access to the `demo` App and an automatic Mock payment connection. It passes `handoff: true` to the service SDK when preparing a transaction so its own service receives fulfillment and refund changes. The service can verify or refund its original order with the SDK even when handoff is omitted. The browser uses the buyer SDK to confirm a quote and start payment. The SQLite volume persists fulfillment and refund cursors across restarts. The sample refund request is limited to a single USD 2.00 adjustment per demo order.

The preview build bundles `browser.mjs` with esbuild, includes the built Commerce service SDK as `commerce-server-sdk.cjs`, and runs `server.mjs` under Node 22 alongside Commerce. Mount a writable directory at `/demo-data`. Supply `COMMERCE_DEMO_ORIGIN`, `COMMERCE_DEMO_CORE`, `COMMERCE_DEMO_CONNECTION` and the demo's own `COMMERCE_DEMO_IDENTITY_SECRET` at runtime. Public mounting uses a separate Gateway scope named `commerce-demo`.

## Standalone handoff consumer

Run the SDK reference consumer from the repository root using Node 22. Register a separate business service for the example, bind it to the Commerce App and grant `order:verify` and `commerce:fulfillment:report`. Assign that service as the handoff destination on an isolated Mock product or purchase draft. Use a new SQLite file for each Mosaic deployment and keep it across restarts. The preview storefront above uses its own consumer and receipt format.

```sh
pnpm --filter '@mosaic-base/commerce-server-sdk...' run build
node --test examples/commerce-business-demo/handoff-consumer.test.mjs

COMMERCE_HANDOFF_GATEWAY=http://localhost:8084 \
COMMERCE_HANDOFF_APP=demo \
COMMERCE_HANDOFF_SERVICE=handoff-example \
COMMERCE_HANDOFF_ENVIRONMENT=sandbox \
COMMERCE_HANDOFF_DB=/path/to/handoffs.sqlite \
COMMERCE_HANDOFF_SECRET_FILE=/path/to/service-identity-secret \
node examples/commerce-business-demo/consume-handoffs.mjs both
```

The command reads one page per stream. Run it again to continue, or pass `refunds` or `fulfillments` to advance one stream on its own. The `receipts` option retries stored fulfillment reports without reading new tasks. A failed stream leaves the other stream's progress usable. Commerce uses the sandbox delivery environment for both Mock and Sandbox payments.

Each page commits its cursor, order and approved refund facts, and any newly issued card together. A card's receipt is persisted before the SDK reports it to Commerce. When a report succeeds but its response is lost, the next run sends the same receipt. A pre-existing receipt from an outside consumer needs reconciliation before this example can take over that order.

The example's unused card policy applies partial refunds as recorded adjustments. A full refund disables an issued card and prevents issuance if it is already known. The consumer checks the original order and its approved refunds before issuing. A refund committed after that read is applied by the refund stream on a subsequent poll. Check `getCard(orderNo)` on the local consumer when validating the current entitlement. Commerce keeps the original payment and fulfillment history. For external delivery, use the durable receipt as the basis for a delivery idempotency key, and apply the business's policy for used entitlements.
