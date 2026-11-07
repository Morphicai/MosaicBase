# Order Service

Current status: **coming soon — not open yet.** A default install and startup do not register this business, and the admin console shows no entry for it. The source and its business data stay in the repository; it joins the platform after its own acceptance passes.

An independent order domain: products, orders, payment providers and fulfillment. The mock purchase loop and a real payment-gateway acceptance are separate efforts; what remains is tracked in the [extract-order-service change](../../openspec/changes/extract-order-service/tasks.md).

```sh
pnpm --filter @mosaic-base/order-service migration:run
pnpm --filter @mosaic-base/order-service dev
pnpm --filter @mosaic-base/order-service test
```

Development port `8104`, admin frontend slot `8105`. Environment and database configuration are in the [environment guide](../../docs/ENVIRONMENT.md) and the [port registry](../../docs/PORT_ALLOCATION.md). The service catalog and the Gateway provide platform access — browsers never call a business service port directly.

More: [purchase loop](../../docs/history/ORDER_PURCHASE_LOOP.md) (Chinese), [platform architecture](../../ARCHITECTURE.md), [Gateway contract](../../docs/GATEWAY_SCOPE_ROUTING.md).
