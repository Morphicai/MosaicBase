# Order Service

当前状态：**敬请期待，暂不开放**。默认安装与启动不登记此业务，管理后台不展示入口。源码和业务数据保留，后续完成独立验收后再接入。

独立订单域：商品、订单、支付 Provider 和履约。Mock 购买链路与真实支付网关验收分开，剩余收口见 [变更清单](../../openspec/changes/extract-order-service/tasks.md)。

```sh
pnpm --filter @mosaic-base/order-service migration:run
pnpm --filter @mosaic-base/order-service dev
pnpm --filter @mosaic-base/order-service test
```

开发端口 `8104`，管理前端槽位 `8105`；环境和数据库配置见 [环境指南](../../docs/ENVIRONMENT.md)、[端口登记](../../docs/PORT_ALLOCATION.md)。服务目录与 Gateway 提供平台接入，浏览器不直接调用业务服务端口。

[购买链路](../../docs/history/ORDER_PURCHASE_LOOP.md)、[平台架构](../../ARCHITECTURE.md)、[Gateway 契约](../../docs/GATEWAY_SCOPE_ROUTING.md)。
