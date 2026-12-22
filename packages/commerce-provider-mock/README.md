# Commerce Mock provider

Commerce Mock runs as a separate service in development and isolated acceptance environments. It owns its merchant catalogs, test transactions, checkout sessions, refund requests, billing periods and pending events in SQLite. Commerce loads the approved Node and Browser targets of `app.commerce-mock.payment` and keeps its own products, orders and fulfillment records.

## Build and register

```sh
docker build -f packages/commerce-provider-mock/Dockerfile -t mosaic/commerce-provider-mock:local .
```

Add `docker-compose.commerce-mock.yml` to the Mosaic and Commerce Compose configuration. Set `MOSAIC_COMMERCE_ENV=development` and `MOSAIC_COMMERCE_MOCK_ENABLED=true`. Use the Portal origin for `MOSAIC_PORTAL_PUBLIC_URL`. The Mock image stores its state on the `commerce-mock-data` volume. [Commerce setup](../order-service/README.md#run-commerce-with-mosaic)

1. Open **Services → Add application** and discover `http://commerce-provider-mock:8200`. Approve the declared routes and grant `auth:introspect` and `commerce:provider-events` to `commerce-mock`.
2. Activate `app.commerce-mock.sdk` from **MF releases**. Give the existing `order-service` entry `shell-config:read` and `commerce:provider-control` and issue its private Node credential for `app.commerce-mock.payment` from Core. Mount the credential as the protected file named by `COMMERCE_MF_CREDENTIAL_FILE`. Restart the order service. [Private Node credentials](../../docs/MF_REGISTRY.md#discover-and-enable-a-business-extension)
3. In Commerce Admin, select the dynamic capability and enter Gateway scope `commerce-provider-mock`. Create a paused `mock` connection with merchant ID `mock-manual` or `mock-automatic`, then enable it and bind a product. The two merchant IDs select the required buyer interaction. A configuration with supplier pricing can bind `mock-pack-usd` or `mock-monthly-usd`.
4. Use the existing Commerce shop to buy. To verify asynchronous delivery, close the shop after confirming the simulated card-free checkout and look up the original order in Admin or the Internal API. Check the same order after a partial refund or through the fulfillment and refund-change cursors. [Business delivery and refunds](../order-service/README.md#business-delivery-and-refunds)

The connection check probes both checkout endpoints through Portal without a buyer session and verifies a read against the provider transaction store. Compose uses `COMMERCE_MOCK_PORTAL_ORIGIN` for server-to-Portal access and `MOSAIC_PORTAL_PUBLIC_URL` for the buyer Origin header.

## Manage the supplier catalog

The Mock service seeds `mock-pack` and its two sample prices for each demo merchant. A Mock operator with access to the container can add or update that merchant's catalog by supplying a JSON document to the provider's CLI. Commerce reads supplier products and prices through the existing MF contract. Its Admin binds an existing Mosaic product to an external Product and Price on the selected connection.

```sh
docker compose -f docker-compose.cms.yml -f docker-compose.commerce.yml -f docker-compose.commerce-mock.yml \
  exec -T commerce-provider-mock node catalog-admin.mjs mock-automatic < catalog.json
```

```json
{
  "products": [
    { "externalProductId": "demo-credits", "name": "Demo credits", "status": "active" }
  ],
  "prices": [
    {
      "externalPriceId": "demo-credits-usd",
      "externalProductId": "demo-credits",
      "name": "One-time USD",
      "status": "active",
      "amountMinor": 900,
      "currency": "USD",
      "billingInterval": null
    }
  ]
}
```

Use `billingInterval: "month"`, `"quarter"`, or `"year"` for recurring prices and `null` for a one-time price. The built-in `mock-pack` catalog includes `mock-monthly-usd`, `mock-quarterly-usd`, and `mock-annual-usd`. Each import applies atomically to the named merchant. To stop new quotes on a product or price, resubmit the entry with `status: "archived"`. To change a price's product, currency, or billing interval, create a new price ID and update the Mosaic binding. A change in amount applies to new quotes and causes first checkout attempts on a stale quote to fail. Existing transactions remain queryable at their recorded amounts. The container can read the updated catalog immediately.

## Verify

```sh
pnpm --filter @mosaic-base/commerce-contract run build
pnpm --filter @mosaic-base/commerce-provider-mock run test
MOSAIC_COMMERCE_TEST_PROVIDER=mf pnpm --filter @mosaic-base/order-service run verify:closed-loop
```

The Compose check uses locally built Mosaic Core, Portal, Default Site, Admin and order-service images. Set `MOSAIC_COMMERCE_MOCK_IMAGE=mosaic/commerce-provider-mock:local` or point at a local replacement tag. CI can run the same isolated check. To include a compatible release switch and rollback, build the reference image with `--build-arg COMMERCE_MOCK_ACCEPTANCE_RELEASE=true` and run with `MOSAIC_COMMERCE_TEST_RELEASE_SWITCH=true`. The isolated Compose project enables fixtures for supplier price changes, unpaid and recovered renewals, and reaching a scheduled cancellation date. The store tests verify the exported capabilities and confirm that a capture and its event survive reopening the database. [Platform image overrides](../order-service/README.md#verification)

For a new first-party provider, structure its application declaration and dual-target build like this package and implement the public payment contract. The Node factory receives the host's scoped operation caller. The Browser factory receives a checkout scope and opens the original buyer session. Store and authenticate provider events in the provider service, then let Commerce query the original transaction through the Node target. [Application publishing](../../examples/application-declarations/tooling.md) · [Commerce MF design](../../docs/public-build/COMMERCE_PROVIDER_MF_DESIGN.md)
