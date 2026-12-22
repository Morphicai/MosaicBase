# Commerce business catalog demo

Checkout examples for a dental voucher and campaign package. The demo owns its catalog and SQLite-backed fulfillment records. Commerce owns the order, Mock payment and refund evidence.

In the local Commerce preview, open `/api/commerce-demo/v1/shop` from the Portal origin. Sign in with a preview buyer account. Use `/shop` for the regular Commerce catalog.

The demo uses a dedicated service identity with access to the `demo` App and an automatic Mock payment connection. It passes `handoff: true` to the service SDK when preparing a transaction so its own service receives fulfillment and refund changes. The service can verify or refund its original order with the SDK even when handoff is omitted. The browser uses the buyer SDK to confirm a quote and start payment. The SQLite volume persists fulfillment and refund cursors across restarts. The sample refund request is limited to a single USD 2.00 adjustment per demo order.

The preview build bundles `browser.mjs` with esbuild, includes the built Commerce service SDK as `commerce-server-sdk.cjs`, and runs `server.mjs` under Node 22 alongside Commerce. Mount a writable directory at `/demo-data`. Supply `COMMERCE_DEMO_ORIGIN`, `COMMERCE_DEMO_CORE`, `COMMERCE_DEMO_CONNECTION` and the demo's own `COMMERCE_DEMO_IDENTITY_SECRET` at runtime. Public mounting uses a separate Gateway scope named `commerce-demo`.
