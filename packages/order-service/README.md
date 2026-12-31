# Order Service

Commerce is an optional built-in Mosaic service. The local acceptance covers one-time and monthly Mock purchases, fulfillment handoff and original-order refunds. The order image initializes its schema in its own database before opening its health endpoint. Use a fresh order volume for isolated acceptance. Manual and automatic Mock checkout, signed notifications and delayed refunds passed local acceptance. [Provider foundation evidence](../../openspec/changes/archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md) · [Paddle one-time acceptance evidence](../../openspec/changes/archive/2026-12-29-add-commerce-paddle-checkout/tasks.md#实施证据)

## Run Commerce with Mosaic

Build the image from the repository root.

```sh
docker build -f packages/order-service/Dockerfile -t mosaic/order-service:local .
```

Platform operators publish the order image with the [Commerce overlay](../../docker-compose.commerce.yml) as part of the [CMS composition](../../docker-compose.cms.yml). Keep `/data` on a dedicated volume across image updates. Mosaic Admin handles service registration, Gateway approval and Commerce operations. Use `MOSAIC_COMMERCE_ENV=development` and `MOSAIC_COMMERCE_MOCK_ENABLED=true` for isolated Mock testing. `MOSAIC_COMMERCE_MOCK_FAIL_FIRST=demo/retry-pack` makes the first payment attempt for that sample product fail. Each retry references the failed attempt.

Set `MOSAIC_COMMERCE_APPS` to a JSON array of enabled apps. The example uses the ID of an already authorized Mosaic administrator, the standard buyer Realm, the browser-facing Portal origin and the registered service key of the business backend.

```json
[
  {
    "appKey": "demo",
    "realmKey": "default-client",
    "publicOrigin": "http://localhost:8086",
    "adminIds": ["1"],
    "serviceKeys": ["my-business-api"]
  }
]
```

```sh
docker compose -f docker-compose.cms.yml -f docker-compose.commerce.yml up -d --build
```

Mosaic creates the service's derived credentials in the private Compose volume. The service reads them from `SERVICE_IDENTITY_SECRET_FILE` and `GATEWAY_CONTEXT_SECRET_FILE`. Standalone installations can mount the equivalent derived credentials at those paths.

The container checks readiness on loopback after its database migrations. Core uses a signed Internal Gateway request for `/health` and reads the V2 declaration from the private service origin.

In **Services**, register the trusted `order-service` identity at `http://order-service:8104` with scope `commerce` and the Internal target. Use **Add application** with that same private origin, then review and approve the V2 candidate. Upgrading an existing installation uses its existing service record. Check the candidate's grants against the installed service. The bundled workspace uses the trusted deployment origin recorded during registration. Approve `auth:introspect` for Commerce authorization, and approve `shell-config:read` and `commerce:provider-control` when the installation uses those capabilities.

| Plane | Target base path |
| --- | --- |
| Public API | `/public` |
| Admin | `/admin` |
| Internal | `/` |

The approved declaration supplies the Commerce Admin workspace and its four entry permissions. The operator can then enable **Trading only**, **Shop**, or **Hosted checkout** per Commerce App. The page setup reserves and binds each optional entry before it becomes public. Page URLs and checkout returns are approved separately from Gateway scopes. When upgrading, retain the existing page records and hosted addresses while their sessions are active.

## Purchase and verification

1. In Commerce Admin, select the app and create a product draft. For a local test, create and enable a Mock payment connection under **支付连接**. Open **渠道** on the draft, select that connection, enter a positive price in minor units and publish the product. Use `sample-receipt` for a local receipt or configure an authorized business delivery service.
2. Open the buyer shop and sign in to the app's Realm. Select a channel returned by the product list, request a quote and show the buyer the subtotal, tax, total, currency and any billing interval. After confirmation, create the order with that `quoteId` and a buyer-generated `requestId`. Keep that pair together when retrying after a lost response. Request and confirm a fresh quote if the original offer expired or the binding changed.
3. Confirm via `POST /api/commerce/v1/apps/demo/orders/{orderNo}/pay`. Use an empty JSON object for the initial confirmation or to resume an unknown result. For a confirmed failure, submit the failed `paymentId` in `retryOf`. Cookie-based writes use the registered Portal origin. With unified checkout disabled, automatic Mock checkout returns the verified result immediately. Manual checkout returns a `checkout` action for the original payment attempt.
4. Retrieve the same order in the buyer order API or Admin. The business backend reads `GET /internal/commerce/v1/apps/demo/orders/{orderNo}` using its verified service identity and an explicit `order:verify` grant. The app binding must also include that service key. For an individual attempt, append `/payments/{paymentId}`.

The response includes the Mosaic order number, app, verified buyer identifier, immutable product snapshot, amount in minor units, currency, payment status and mode, and fulfillment status. The sample receipt identifies a simulated fulfillment. The application manages its own customer entitlements.

### Unified checkout for one-time purchases

In **Commerce → Application settings**, choose **Set up checkout**, review the application, Realm and primary Portal origin, then approve a path such as `/checkout`. This registers one first-party Page Zone pointing to `order-service:/checkout`. Applications may share the entry. A separate Shop is optional. Portal caches the page directory for 60 seconds by default. Before directing a buyer there, verify that the approved path serves the checkout shell with the expected `mosaic-checkout-path` metadata and that the intended provider connections are ready.

- Existing Shop orders use `startPayment` as before. A new one-time attempt redirects to the checkout page. The page authenticates the buyer before submitting the transaction. Existing direct attempts and subscriptions keep their original flow.
- For a product, use [the buyer SDK](../commerce-web-sdk/README.md#hosted-checkout). For a business-priced purchase, use [the service SDK](../commerce-server-sdk/README.md#hosted-checkout). Keep the original request ID on retry.
- A mapped site needs an active site identity, the correct Commerce application and explicit API grants. Approve `POST /v1/apps/:appKey/checkouts` for product selection or the existing order and pay rules for Shop. Limit choices with `resourceKeys` containing connection IDs. The older single `resourceKey` still grants one connection. Configure one form only.
- A mapped Shop returns to its original order page. A custom application can register a receipt path such as `/billing/orders/{orderNo}`. This path is relative to the primary origin or the custom site's approved mount. The application supplies the receipt page. If the target changes, checkout keeps the verified status on screen. Never accept a client-supplied return URL.
- A session starts with a 15-minute lifetime. A confirmed quote retains its original five-minute payment window. Once that window closes the buyer can check the original order but cannot initiate another payment from an expired quote. Only verified server-side evidence marks the order paid.

Use `MOSAIC_COMMERCE_TEST_PROVIDER=mf MOSAIC_COMMERCE_TEST_UNIFIED_CHECKOUT=true` with the isolated browser test below. Build the buyer and service SDKs and the independent Mock image first.

For the cross-site case, run `MOSAIC_SITE_LOGIN_CHECKOUT=true node scripts/site-login-acceptance.mjs` from the repository root after building Core, Portal, Default Site, Order Service and the browser SDKs. An isolated HTTPS business site outside the Portal's parent domain signs in via OIDC, selects an authorized payment option and verifies the original order on its return page. The script uses a temporary database and local Mock payments.

### Direct Mock checkout modes

| Compose setting | Behavior |
| --- | --- |
| `MOSAIC_COMMERCE_MOCK_CHECKOUT=manual` | The shop opens a simulated checkout with the confirmed total. The buyer can confirm payment, close the dialog and resume, or cancel the original pending payment. |
| `MOSAIC_COMMERCE_MOCK_CHECKOUT=automatic` | The default. The normal pay endpoint completes the Mock payment using the same simulated capture and order verification. |

For manual checkout, use the `paymentId` in the server response to call `POST /api/commerce/v1/apps/{appKey}/orders/{orderNo}/payments/{paymentId}/checkout` with an empty JSON object. Append `/cancel` to close the unpaid attempt. An expired quote or stopped connection blocks checkout completion. The current order remains available for authorized verification.

Set `MOSAIC_COMMERCE_MOCK_WEBHOOK_SECRET` only for local signed notification testing. Notifications enter through `POST /api/commerce/v1/webhooks/mock/{appKey}/{connectionId}`. The isolated acceptance test sends a signed event and verifies that the original payment is checked without browser participation. Administrators with order write permission can also use **核对付款** on the original order.

### Buyer request bodies

Request `POST /api/commerce/v1/apps/demo/products/{productCode}/quotes` using the `bindingId` from `GET /api/commerce/v1/apps/demo/products`. Custom storefronts send a `billing` object with `email`, `countryCode` and, where applicable, `postalCode` for supplier-priced channels. The built-in shop requests `demoBilling: true` for one-time Paddle Sandbox purchases. The service uses the test address `US 10001` and a synthetic email scoped to the signed-in buyer. Send either `billing` or `demoBilling` for this channel. The quote includes `quoteId`, `expiresAt`, `subtotalMinor`, `taxMinor`, `amountMinor` and `currency`.

For example, a supplier-priced quote can return the following amounts. The catalog exposes the supplier base price as `displayPrice` and uses `price: null` for channels requiring a provider quote.

The built-in shop opens the purchase dialog when a buyer clicks **Buy**. It shows the current quote and creates an order when the buyer selects **Confirm purchase**. Product cards can display the configured Mosaic `price` or a resolved `checkoutPrice`. Paddle supplies the latter for explicitly tax-inclusive Sandbox prices after previewing the demo address. Manage the tax mode on the Paddle Price.

Custom storefronts choose when to call `buyer.quote(productCode, input)`. The exported `BuyerQuoteInput` accepts the channel binding, price option, language, requested currency, and billing details. The server resolves and validates the resulting amount. A business backend that sets a contract or membership price can prepare a transaction through the Internal API with the `commerce:transaction:prepare` and `commerce:transaction:price` grants. The buyer SDK can read the prepared transaction and confirm it with the existing transaction methods.

**My orders** uses `buyer.listOrders({ cursor, limit })` to list the signed-in buyer's orders for the current Commerce App, newest first. Results contain the order number, purchased name, creation time, payment status and amount with currency. To open the original order, pass its number to `buyer.getOrder(orderNo)`.

```json
{
  "quoteId": "d1aec9c9-3473-4ca0-9267-19d0247a5388",
  "subtotalMinor": 700,
  "taxMinor": 62,
  "amountMinor": 762,
  "currency": "USD"
}
```

Request and confirm a new quote when the server returns `409` for an expired or changed binding. A catalog failure on one supplier channel can be surfaced against that channel while preserving local-priced channels.

Send `POST /api/commerce/v1/apps/demo/orders` with two fields.

```json
{
  "quoteId": "d1aec9c9-3473-4ca0-9267-19d0247a5388",
  "requestId": "purchase-2841"
}
```

### Paddle catalog connection

The order image includes the Paddle catalog and quote adapter and the browser checkout helper. For the self-managed sandbox, create a `sandbox` environment in Mosaic Admin secret management and save a shared Paddle API key there. Pass its `group/key` reference to Core as `MOSAIC_COMMERCE_PADDLE_SANDBOX_KEY_REF`. Core resolves the sandbox value at startup and writes it into the Commerce identity volume. The order service mounts that volume read-only and reads the key file on each Paddle operation.

Provide the non-secret connection metadata via `MOSAIC_COMMERCE_PADDLE_CONNECTIONS` in Compose. Reserve `COMMERCE_PADDLE_SANDBOX_API_KEY` for this sandbox file. Other standalone connections can provide the environment variable named by `apiKeyEnv` or its `_FILE` counterpart. To apply a value rotated in Admin, restart Core with the same reference and recheck the merchant in the order service. Clearing the reference and restarting Core removes the projected sandbox key.

```json
[
  {
    "appKey": "demo",
    "connectionId": "paddle-sandbox",
    "mode": "sandbox",
    "sellerId": "slr_01k1e8w9df9pz73s399svdkxtg",
    "apiKeyEnv": "COMMERCE_PADDLE_SANDBOX_API_KEY"
  }
]
```

Use the same app, connection ID and environment in **支付连接**. The service checks the authenticated seller and environment before saving the connection. In **渠道**, read the supplier catalog, select an existing product and price, and use **核对商品和价格** to refresh the current terms. Register a new connection ID for a different seller or environment. [Mosaic secrets management](../../openspec/specs/secrets-management/spec.md) · [Paddle API identity](https://developer.paddle.com/api-reference/api-root/get-api-root/)

For one-time Sandbox checkout, configure the Commerce shop origin and a sandbox Paddle.js `clientToken` on this deployment connection. Add `webhookSecretEnv` with the value `COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET` and project the corresponding Admin sandbox secret through `MOSAIC_COMMERCE_PADDLE_SANDBOX_WEBHOOK_SECRET_REF`. Enable platform delivery to `/api/commerce/v1/webhooks/paddle/{appKey}/{connectionId}` for `transaction.created`, `transaction.paid`, `transaction.completed`, `transaction.canceled` and `adjustment.updated`. The runtime key needs checkout settings and saved payment method read access. Use an isolated Sandbox buyer with no saved payment methods and keep that account feature disabled for this flow. Keep the channel paused until its checkout and signed delivery are verified. [Paddle one-time archive](../../openspec/changes/archive/2026-12-29-add-commerce-paddle-checkout/tasks.md) · [Paddle monthly subscription archive](../../openspec/changes/archive/2026-12-30-add-commerce-paddle-subscriptions/tasks.md)

Approve the exact hostname that serves Paddle Checkout in **Settings → Website approval**. With unified checkout enabled, set the Paddle connection’s `checkoutOrigin` to the primary HTTPS Portal origin. The originating application sends the buyer to that page. Direct Shop checkout still requires approval on its own host. Keep the existing default payment link. Check the configured domain in the correct Paddle environment before acceptance. [Paddle checkout domains](https://developer.paddle.com/api-reference/checkout-domains/)

### Merchant-configured Paddle Live

Use your own Paddle Live merchant and approved HTTPS checkout domains. Configure the default payment link in that Live account. Add a separate deployment connection to `COMMERCE_PADDLE_CONNECTIONS` with:

```json
{
  "appKey": "demo",
  "connectionId": "paddle-live",
  "mode": "live",
  "sellerId": "slr_00000000000000000000000000",
  "apiKeyEnv": "COMMERCE_PADDLE_LIVE_API_KEY",
  "clientToken": "live_REPLACE_WITH_CLIENT_SIDE_TOKEN",
  "clientTokenId": "ctkn_00000000000000000000000000",
  "notificationId": "ntfset_00000000000000000000000000",
  "webhookSecretEnv": "COMMERCE_PADDLE_LIVE_WEBHOOK_SECRET",
  "webhookUrl": "https://cms.example.com/api/commerce/v1/webhooks/paddle/demo/paddle-live"
}
```

Keep the API key and notification secret in their server-side environment variables or mount them using the corresponding `_FILE` values. Use separate credentials in Sandbox and Live. On the Live merchant, configure an active platform webhook for `transaction.completed` and `adjustment.updated`. The read-only readiness check uses `checkout_settings.read`, `checkout_domain.read`, `client_token.read` and `notification_setting.read` in addition to the account, catalog, transaction, customer, address, payment method and adjustment permissions used by the adapter. Leave saved payment methods disabled for this integration. After rotating a key or notification secret, rerun the readiness check on that connection. The previous check stops authorizing new sales when the effective credentials or recovery settings change.

Create the Live connection paused in the production deployment. In **Payment connections**, run the readiness check and review the result before enabling sales. Bind an active one-time Paddle Price in **Channels**. Live subscriptions and sandbox demo billing cannot be selected. The integration fixtures exercise the Live contract with simulated Paddle responses and preserve the separate Sandbox regression cases. [Paddle Live configuration](https://developer.paddle.com/build/go-live-checklist/) · [Paddle notification destinations](https://developer.paddle.com/api-reference/notification-settings/get-notification-setting/)

Pause new purchases to stop issuing quotes and payment actions while the original connection continues to verify callbacks and recover payments and refunds. Preserve its merchant, credentials and approved callbacks until the original records are settled. A rollback with existing Live transactions needs a release that can still verify them.

### Business delivery and refunds

For any confirmed paid order (Mock in isolated development or Paddle Sandbox/Live), open the order in Commerce Admin to request a full or partial refund in the original payment currency's minor units. The Admin API is `POST /admin/commerce/v1/apps/{appKey}/orders/{orderNo}/refunds` and requires app access and `order-service:refund:write`.

```json
{
  "requestId": "b78ca68a-5849-4ebd-988d-60be75d4b670",
  "amountMinor": 200,
  "reason": "Partial refund requested by buyer"
}
```

Retry an interrupted request with the original `requestId`, amount and reason. `POST /admin/commerce/v1/apps/{appKey}/orders/{orderNo}/refunds/{refundId}/recover` (`order-service:refund:write`) first looks for the original adjustment and can resume the same application on a provider with idempotent requests. To query only, use the original-record check below. Use `POST /admin/commerce/v1/apps/{appKey}/orders/{orderNo}/sync` (`order-service:order:write`) to reconcile an order from its original provider connection, `POST /admin/commerce/v1/apps/{appKey}/orders/{orderNo}/refunds/sync` (`order-service:order:write`) to refresh pending refunds and discover refunds initiated directly in Paddle Dashboard, and `GET /admin/commerce/v1/apps/{appKey}/provider-connections/{connectionId}/events` (`order-service:provider:read`) / `POST .../events/{eventId}/retry` (`order-service:provider:write`) to inspect or retry durable webhook deliveries. Mock approves immediately by default (`MOSAIC_COMMERCE_MOCK_REFUND_DELAY_MS` exercises pending approval). The order retains its original payment, and the buyer, Admin and authorized business service can query the refund on that order.

The service identity with `order:verify` and the configured app binding can call `GET /internal/commerce/v1/apps/{appKey}/fulfillments` and `GET /internal/commerce/v1/apps/{appKey}/refund-changes`. Each response returns `items` and `nextCursor`. In the next request, send the cursor as `?cursor=…`. Save each endpoint's cursor after applying the page. Empty pages can be polled from the same position.

Use the app and order number to deduplicate delivery. Use the app and refund ID to deduplicate approved refund changes. A refund may arrive after delivery has already been processed. The original order retains its payment and delivery history. The business service decides which entitlements to grant or recover.

#### Investigate pending payments and refunds

In **Commerce → Orders → View recovery list**, select **Payment** or **Refund**, then filter by connection, environment and minimum waiting time. The API is `GET /admin/commerce/v1/apps/{appKey}/recovery?kind=payment`. Filter parameters are `mode`, `connectionId`, `minAgeMinutes` and `page`. The current App and order read permission control access. Records without a stored start time appear only when the age filter is empty.

Use **Check original record** to query the original attempt or application. Payment checks also require `order-service:order:write`, and refund checks require `order-service:refund:write`. The check records the operator, timestamp, record ID and outcome on the order timeline. A match can settle the original payment or update the original refund based on provider evidence. An incomplete search, conflicting evidence, unavailable lookup or no matching record leaves the transaction awaiting review. An unknown refund retains its reserved amount. The existing **Recover original refund** action may resume submission only when the original provider guarantees idempotency and the original application can be reused. For renewal attempts, open the order to sync the subscription.

#### Delivery status and recovery

The order starts `pending`. Verified Mock capture sets the order to `paid` and its payment attempt to `succeeded`. Read the current order with `GET /api/commerce/v1/apps/{appKey}/orders/{orderNo}` using the buyer session for that app, realm and order. The buyer SDK shows `delivery: "delivered"` after successful fulfillment. An operator can read the order and its `/events` from `/admin/commerce/v1/apps/{appKey}/orders/{orderNo}` with app access and `order-service:order:read`.

- **Built-in Mock receipt.** The paid order's fulfillment can remain `pending` until processed. A sample receipt error records `failed` while the order stays `paid`. To retry, use `POST /admin/commerce/v1/apps/{appKey}/orders/{orderNo}/fulfillment/retry` with app access and `order-service:order:write`. A successful retry records `succeeded`. Repeated retries return the existing success without adding an attempt or another success event.
- **Business service delivery.** Read the original `GET /internal/commerce/v1/apps/{appKey}/fulfillments` page with the authorized service identity, apply the task idempotently in the business system, then send `PUT /internal/commerce/v1/apps/{appKey}/orders/{orderNo}/fulfillment` with `{ "receipt": "…" }`. Reporting also requires `commerce:fulfillment:report` and the order's assigned service. If the process stops after issuing the entitlement, Commerce remains `pending` until a report arrives. Replay the saved cursor and return the existing receipt for that order. Concurrent or repeated identical reports return the first `succeeded` result with the same attempt count. A different receipt after success returns `409`.

## Fixed-period subscriptions

Create the product with **订阅** (`purchaseType: subscription`), then configure its sales plans under **销售渠道**. For Mosaic pricing, choose the billing interval in the plan. For provider pricing, choose a recurring Price supported by the connection. The Paddle integration supports a one-month cycle. A published price update applies to new first purchases. Each existing subscription keeps its original terms.

In Admin, reuse the same optional subscription group key when creating mutually exclusive products, such as monthly and annual membership. The group is fixed at creation. Commerce reserves the group per application, realm and buyer before starting payment. A scheduled cancellation releases nothing until the provider confirms the subscription ended and its paid term has expired. Renewals and business fulfillment still use the original order and subscription snapshots.

List groups with `GET /api/commerce/v1/apps/{appKey}/subscription-groups`. The public group directory includes only groups with sellable products. Pass `?subscriptionGroup=membership` to `GET /products` or the signed-in buyer's `GET /subscriptions`. An unknown group returns an empty list.

Authorized business services can query the same resources under `/internal/commerce/v1/apps/{appKey}` with the existing `order:verify` grant and application binding. Internal subscription queries require both `realmKey` and `userId`; pass `subscriptionGroup` to scope the result to a group. The Internal and Admin group directories include groups configured on unpublished products for the authorized app.

The buyer places and confirms the first order through the same purchase endpoints. After verification, the order links to a subscription and its first paid period. Each supplier renewal transaction has its own order and period. Its payment attempts are available in `payments` on that order. A pending or failed renewal retains its period and leaves `paidAt` empty. The service records the successful attempt's actual payment time alongside the supplier's period boundaries.

For a Paddle Sandbox monthly product, bind an active Paddle Price with a one-month billing cycle and no trial. Grant the original Sandbox API key `transaction.read`, `subscription.read`, and `subscription.write` in addition to the checkout permissions. Subscribe the existing signed notification destination to `subscription.created`, `subscription.updated`, `subscription.past_due`, `subscription.canceled`, `transaction.completed`, `transaction.payment_failed`, and `transaction.past_due`. Once the first order is paid, open the subscription from its order or from **My subscriptions** and schedule cancellation for the end of the period. Match the Paddle transaction and its captured amount to the original order. Read the cancellation schedule on the original Paddle subscription and compare its effective time and paid period with the order in Mosaic. Verify each renewal against its own period and order. For business handoff, assign an authorized delivery service to the product before the buyer checks out so the original order retains that service. Product publication controls new purchases. Each period-end cancellation applies to its own subscription, and the paid period stays in effect until its recorded end. [Paddle subscription read](https://developer.paddle.com/api-reference/subscriptions/get-subscription/) · [Paddle period-end cancellation](https://developer.paddle.com/api-reference/subscriptions/cancel-subscription/)

| Plane | Subscription paths under `/commerce/v1/apps/{appKey}` | Authorization |
| --- | --- | --- |
| Public | `GET /subscriptions/{subscriptionId}`, `POST /subscriptions/{subscriptionId}/cancel` | The buyer's app, Realm and subscription ownership. Mutations use the configured Portal origin. |
| Admin | `GET /subscriptions/{subscriptionId}`, `POST /subscriptions/{subscriptionId}/sync`, `POST /subscriptions/{subscriptionId}/cancel` | App binding and `order-service:order:read` to read, `order-service:order:write` to sync, or order read plus `order-service:subscription:cancel` to cancel. |
| Internal | `GET /subscriptions/{subscriptionId}`, `GET /orders/{orderNo}` | Calling service binding for the app and `order:verify`. |

Send an empty JSON object for buyer cancellation or Admin synchronization. Admin cancellation requires a nonempty `reason`. In Admin, open the original order to inspect subscription periods and payment attempts or use **同步供应商状态** to refresh the subscription. The independent Mock service advances test renewals in its own database and sends a notification for Commerce to verify. The in-process Mock fixture supports on-demand verification from the order volume. The subscription's `nextChargeAt` describes the provider schedule. `paidThrough` is the latest confirmed period end. Use the order's `period.periodId`, `period.paidAt`, and exact interval to verify delivery for an individual billing period. The cancellation time reflects the provider's confirmation, including when a previously issued renewal is settled later.

## Buyer storefront

With Commerce registered as `order-service`, approve the buyer path in **Commerce → App settings → Storefront setup**. Activate the official Browser MF `mosaic.commerce.buyer`. Portal serves the shop, product links and order pages from the same order image. `MOSAIC_COMMERCE_SHOP_APP_KEY` is optional and selects the default Commerce App when several Apps share a store.

Link from a business page using `/shop?product=<product-code>`. Use `returnTo` only for same-origin paths listed in `MOSAIC_COMMERCE_SHOP_RETURN_PATHS`, a comma-separated list of exact paths. A buyer can return to an existing order at `/shop/orders/<order-number>`. The shop presents payment verification and fulfillment separately. [Buyer SDK](../commerce-web-sdk/README.md)

For local demonstration, use the independent Mock with one manual channel and one automatic channel. Publish a one-time product and subscription products in Commerce Admin, then open `/shop` on Portal. The independent Mock catalog includes monthly, quarterly and annual prices. Signed-in buyers can open `/shop/subscriptions` to view their subscriptions and request cancellation at the end of a billing period. The public API shop remains the original acceptance entry. Build the Admin, Commerce and Core images to verify storefront approval and buyer checkout in the browser:

```sh
MOSAIC_COMMERCE_TEST_PROVIDER=mf MOSAIC_COMMERCE_TEST_STOREFRONT=true \
  pnpm --filter @mosaic-base/order-service verify:closed-loop
```

## Verification

```sh
pnpm --filter @mosaic-base/order-service test
pnpm --filter @mosaic-base/order-service verify:closed-loop
```

The second command starts an isolated Compose project from built images and exercises the buyer and Admin interfaces. It advances the Mock fixture in the isolated order volume and verifies both one-time and subscription orders through the three Gateway planes. Set `MOSAIC_COMMERCE_TEST_CHECKOUT=manual` to exercise the checkout dialog, signed notification path and delayed refunds. The default run uses automatic payment. Set `MOSAIC_COMMERCE_TEST_IMAGE_CORE`, `MOSAIC_COMMERCE_TEST_IMAGE_PORTAL`, `MOSAIC_COMMERCE_TEST_IMAGE_ADMIN`, and `MOSAIC_COMMERCE_TEST_IMAGE_DEFAULT_SITE` for the platform images under test. It expects the current Core build with support for the Commerce service identity and `order:verify`, and uses `MOSAIC_COMMERCE_IMAGE` for the order-service image.

For the business delivery scenario, set `MOSAIC_COMMERCE_TEST_PROVIDER=mf`, `MOSAIC_COMMERCE_TEST_TRANSACTION_ENGINE=true` and `MOSAIC_COMMERCE_MOCK_IMAGE` to the independent Mock fixture image. Build the Commerce browser and server SDKs in the same checkout first. The scenario creates a synthetic buyer and service identity, confirms the same quote concurrently, and stops the local voucher issuer after its first write. It then replays the fulfillment page and reports the receipt concurrently. Check the output for one payment attempt, one voucher write, one recorded fulfillment attempt and one success event per order.

Set `MOSAIC_COMMERCE_TEST_PROVIDER=mf` to verify the independent reference provider. The check activates both MF targets, signs into the existing storefront and Commerce Admin, and checks the same order through the Internal API. Build the separate Mock image and follow its registration guide for local development or CI. [Reference Mock provider](../commerce-provider-mock/README.md)

### Commerce 后台工作区

从 Mosaic Admin 的 Commerce 菜单进入。原单可使用 `/embed/order-service?app=<应用>&order=<订单号>` 直达，应用范围与读权限由订单服务复核。

- **订单与审计**。通过 Admin Gateway 的 `GET /admin/commerce/v1/apps/:appKey/orders` 查询摘要。支持 `orderNo`、`from`、`through`（UTC 日期）、`status`、`mode`、`connectionId`、`limit`、`cursor`。响应包含 `items` 和 `nextCursor`。下一页继续使用原筛选条件。订单的工作区详情和审计分别位于 `orders/:orderNo/workspace` 与 `orders/:orderNo/events`。
- **连接运维**。在 Services 中批准供应商能力与发行，在 Commerce 中录入商户、环境和批准的 Gateway scope。打开连接详情运行核验，从核验项查看阻塞原因。启售时重新核验已批准且实载的发行。发行变更后重新核验并启售。停售后继续从原单核对存量付款、订阅及退款。事件诊断提供脱敏编号、查证结果及授权补查。
- **商品运营**。每个商品可按连接分别绑定 Mosaic 本地价格或供应商 Product / Price。复核已保存渠道时读取供应商现状。归档价格或商品、归属错误和周期冲突可在复核中发现。历史订单保留原报价。
- **原单售后**。退款补查仅查询原申请。对已申请或结果未知的退款，从详情恢复原申请。能用同一键幂等提交的供应商可继续提交，未知金额继续占用可退余额。拥有 `order-service:subscription:cancel` 与订单读权限的客服可确认原订阅的期末取消，待核对结果沿原订阅同步。

本地联验使用独立 Mock、Commerce 和现有 Admin 入口，运行 `MOSAIC_COMMERCE_TEST_PROVIDER=mf pnpm --filter @mosaic-base/order-service verify:closed-loop`。镜像、环境及其他参数沿用本文件的 Compose 验收说明。本机 Docker 默认地址池用尽时，可通过 `MOSAIC_COMMERCE_TEST_SUBNET` 为隔离验收指定空闲子网。

### Commerce applications and markets

In **Commerce → App settings**, open **Storefront setup** for an existing Commerce App or select **Enable application** to create one. A super administrator with service catalog and Commerce write access can confirm the Portal path (default `/shop`) and select a registered client-session Mosaic App and buyer Realm. **Approve and enable** registers or reuses a Page Zone forwarding to the order service at `/storefront` and saves the App binding. Portal route discovery may take up to a minute. In Service management, the store appears under Commerce as a page entry with its own enable control. The order service carries the health and declaration checks. Use **Configure** for operating permissions, markets and the new sales switch. New Commerce Apps start with sales paused.

Administrators can also register a Page Zone in Service management and bind it in Commerce with `order-service:application:write`. Commerce verifies the approved route and identity configuration before saving. `COMMERCE_APPS` initializes missing rows at startup. Subsequent edits use the stored App configuration.

The product editor accepts localized names and descriptions for the App's configured languages. A quote retains the selected display text. The channel editor supports one legacy price or multiple price options. A Commerce price stores currency and an integer amount in minor units. A supplier option stores external references and resolves the amount when Commerce requests a quote. The order list can filter and summarize order amounts by currency.

For isolated multi-App Mock runs, set `MOSAIC_COMMERCE_MOCK_APPS` to the permitted comma-separated App keys. The market acceptance mode `MOSAIC_COMMERCE_TEST_APP_MARKETS=true` loads `demo,market` and exercises two storefronts.

### Unified checkout records, idempotency, and rollback

One-time purchases share a single `op_biz_checkout` record (`checkoutId` = `sessionId`) across direct SDK calls, the built-in Shop dialog, and the optional hosted checkout page.

- **Record states and projection**: Checkout phases (`selecting`, `quoted`, `payable`, `reserved`, `awaitingBuyer`, `verifying`, `review`, `failed`, `paid`) are derived from `op_biz_checkout`, `op_biz_quote`, `op_biz_order`, and `op_biz_payment`. No parallel payment ledger is maintained. `revision` increments on quote selection, order claim, and handoff persistence.
- **Idempotency keys**:
  - `product`: keyed by `requestKey = sha256([appKey, realmKey, userId, "product", undefined, requestId])` and `orderRequestHash = sha256(requestId)` (matching `op_biz_order.request_id`). Legacy direct order creation and unified product checkouts converge on the same `checkoutId` and `orderNo`.
  - `draft`: keyed by `sha256([appKey, realmKey, userId, "draft", serviceKey, quoteId])` and serialized via `op_biz_quote.checkout_session_id`. Once claimed by a Checkout or confirmed into an order, the same quote cannot be consumed by another path.
  - `order`: resolves existing `op_biz_checkout` by `orderNo` (attaching once for legacy orders created prior to unified Checkout).
- **Historical dual-record conflict handling**: If pre-upgrade traffic left both an `op_biz_order` (by `orderRequestHash`) and an `op_biz_checkout` (by `requestKey`, `orderRequestHash = NULL`) pointing to different `orderNo` values, new checkout actions are rejected with `409 Conflict` while read-only order verification and reconciliation remain available.
- **Per-App switch and rollback**: Each `op_biz_commerce_app` stores `legacyOneTimeEnabled` (default `true` after migration 19). Roll out v2 per App, verify single-order/single-payment evidence, and disable `legacyOneTimeEnabled` only after all callers on that App use v2. To roll back safely: re-enable `legacyOneTimeEnabled` or disable same-page execution policy, keep migration 19 columns/indexes and existing transaction rows intact, and continue verifying in-flight payments on their originally bound `checkout_entry` without downgrading the schema while new records exist.

### Administrator setup examples (SDK-only primary app and handoff-only site)

1. **Primary-origin trading App with no official pages**:
   - In **Commerce → App settings**, click **Enable SDK-only trading** (or call `POST /api/workspaces/order-service/storefront-setup` with `tradingOnly: true`, `appKey`, `applicationKey`, `realmKey`, `expectedRevision: 0`, `approved: true`).
   - No Page Zone (`/shop/*` or `/checkout/*`) is provisioned; `salesEnabled` starts `false`.
   - Add a payment connection and explicitly configure its approved HTTPS `executionOrigins` (including `recoveryPath`, e.g. `/billing/orders/{orderNo}`, when using Paddle same-page checkout without official pages) via `PUT /admin/commerce/v1/apps/{appKey}/provider-connections/{connectionId}/execution-origins`.
   - Run readiness checks and enable sales. Buyers on the primary origin execute purchases via `/api/commerce/v2/apps/{appKey}/checkouts` directly in-page.
2. **Handoff-only mapped site (strict least privilege)**:
   - Approve the hosted checkout page on the primary origin (`checkoutPath`, e.g. `/checkout`).
   - In Portal domain identity registration for the mapped site, grant ONLY create + handoff (and optionally single-checkout read), bind `checkoutKinds: ["product"]`, and declare explicit `checkoutDelegation`:

```json
{
  "zoneKey": "partner-site-zone",
  "appKey": "demo",
  "scope": "commerce",
  "prefix": "/store",
  "resourceKeys": ["paddle-sandbox"],
  "allow": [
    "POST /v2/apps/:appKey/checkouts",
    "POST /v2/apps/:appKey/checkouts/:checkoutId/handoff"
  ],
  "checkoutKinds": ["product"],
  "checkoutDelegation": {
    "operations": ["quote", "confirm", "pay", "retry", "refresh"],
    "resourceKeys": ["paddle-sandbox"]
  }
}
```

   - Effective scope check: the mapped site can start a product Checkout and obtain a short-lived primary-origin handoff link, but cannot pass `kind: "draft"` or `kind: "order"`, cannot read `GET /v1/apps/:appKey/orders`, and never receives supplier payment execution payloads. On the primary origin, the hosted page can perform only the intersection of `checkoutDelegation.operations` and primary permissions across the intersection of `checkoutDelegation.resourceKeys`, current site grants, and active connections.

### Unified Checkout API (v2) examples

All one-time buyer surfaces (custom SDK pages, Shop dialog, and optional hosted checkout page) call the same relative routes under `/api/commerce/v2/apps/{appKey}/checkouts`:

```http
POST /api/commerce/v2/apps/demo/checkouts
{"kind":"product","productCode":"pro-pass","requestId":"req-2026-001"}

POST /api/commerce/v2/apps/demo/checkouts/{checkoutId}/quote
{"expectedRevision":1,"bindingId":"<bindingId>","currency":"USD"}

POST /api/commerce/v2/apps/demo/checkouts/{checkoutId}/confirm
{"expectedRevision":2,"quoteId":"<quoteId>"}

POST /api/commerce/v2/apps/demo/checkouts/{checkoutId}/pay
{"expectedRevision":3,"preference":"auto"}

POST /api/commerce/v2/apps/demo/checkouts/{checkoutId}/refresh
{}
```

For a mapped site that delegates execution to the primary origin, call `POST /api/commerce/v2/apps/{appKey}/checkouts/{checkoutId}/handoff` with `{"expectedRevision":1}` to receive a short-lived `{ type: "handoff", checkoutId, revision, url, origin, expiresAt }` link.
