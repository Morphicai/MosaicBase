# Order Service

独立订单域：商品、订单、支付 Provider 和履约。Mock 购买链路与真实支付网关验收分开，剩余收口见 [变更清单](../../openspec/changes/extract-order-service/tasks.md)。

```sh
pnpm --filter @optimus/order-service migration:run
pnpm --filter @optimus/order-service dev
pnpm --filter @optimus/order-service test
```

开发端口 `8104`，管理前端槽位 `8105`；环境和数据库配置见 [环境指南](../../docs/ENVIRONMENT.md)、[端口登记](../../docs/PORT_ALLOCATION.md)。服务目录与 Gateway 提供平台接入，浏览器不直接调用业务服务端口。

[购买链路](../../docs/ORDER_PURCHASE_LOOP.md)、[平台架构](../../ARCHITECTURE.md)、[Gateway 契约](../../docs/GATEWAY_SCOPE_ROUTING.md)。
