# Marketing Service

Current status: **coming soon — not open yet.** A default install and startup do not register this business, and the admin console shows no entry for it. The source and its business data stay in the repository; it joins the platform after its admin pages and independent acceptance are in place.

An independent marketing domain with campaigns, appointments and the related business interfaces. Admin pages, permissions and APIs attach through the service catalog and the Gateway, and the business capability is defined by the server-side controllers.

```sh
pnpm --filter @mosaic-base/marketing-service migration:run
pnpm --filter @mosaic-base/marketing-service dev
pnpm --filter @mosaic-base/marketing-service test
```

Development port `8102`, admin frontend slot `8103`. Environment and schema management are in the [environment guide](../../docs/ENVIRONMENT.md) and the [port registry](../../docs/PORT_ALLOCATION.md).

More: [appointment API](src/business/appointment/API_DOCUMENTATION.md) (Chinese), [platform architecture](../../ARCHITECTURE.md), [Gateway contract](../../docs/GATEWAY_SCOPE_ROUTING.md).
