# Partner Service

Current status: **coming soon — not open yet.** A default install and startup do not register this business, and the admin console shows no entry for it. The source and its business data stay in the repository; it joins the platform after its own acceptance passes.

An independent partner domain covering partners, the points engine and external tasks. Platform identity, permissions and profile data are consumed through the shared SDKs and platform APIs; the admin application attaches through the service catalog and the Gateway.

```sh
pnpm --filter @mosaic-base/partner-service migration:run
pnpm --filter @mosaic-base/partner-service dev
pnpm --filter @mosaic-base/partner-service test
```

Development port `8100`, admin frontend slot `8101`. Environment and schema management are in the [environment guide](../../docs/ENVIRONMENT.md) and the [port registry](../../docs/PORT_ALLOCATION.md).

More: [points engine](src/business/points-engine/README.md) (Chinese), [external task API](src/business/external-task/EXTERNAL_TASK_API.md) (Chinese), [platform architecture](../../ARCHITECTURE.md).
