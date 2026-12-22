# Proposal

## Why

现有 `order-service` 源码具备商品目录、订单和履约的基础，尚未上线。本变更定义订单服务的首次交付，从空订单数据库开始，用一次性商品验证应用隔离、可重试的付款和统一确认。

## What Changes

- 沿用 `packages/order-service` 的服务入口，在同一进程提供商品、订单、付款和履约。单独构建镜像，可随 Mosaic 显式启用，由现有 Gateway 和 Admin 接入。
- 提取独立的 `commerce-contract` 包，定义商品及订单快照、最小货币单位金额、付款请求与结果、服务端核单数据。
- 店铺显示应用的上架商品，服务端按应用、买家和请求 ID 幂等建单。订单服务通过内置 Mock 供应商取得付款结果并统一确认，买家、授权管理员和应用后端使用同一 Mosaic 订单号查看事实。
- 付款确认后，通过已有履约注册机制执行样例处理器并留存回执。应用自行管理 Token 发放、消耗和回收。
- 一套 `/commerce/v1` API、一套商品与订单模型和一套付款状态机。以首版初始化迁移直接建立订单服务的数据结构，启用时使用新的空订单库。
- 订阅和账期在阶段二用模拟续费验证。阶段三接入首个真实支付渠道、渠道 Webhook 和退款；面向业务的订单事件 Webhook 随真实消费者接入单独定义。首期实施清单以模拟购买和核单为验收边界。 [后续路线](design.md#后续路线)

## Capabilities

### New Capabilities

- `commerce-contract` · 可独立构建的共享值对象及付款、核单契约。

### Modified Capabilities

- `order-product-catalog` · 按应用维护、上架和读取固定价一次性商品，保留服务端商品快照。
- `order-purchase-lifecycle` · 幂等建单、独立付款记录、统一确认和有授权的订单核实。
- `order-event-tracing` · 记录首版实际发生的建单、付款和履约事件。
- `payment-provider-registry` · 供应商通过付款契约处理一次付款，Mock 可重放并受环境限制。
- `order-fulfillment` · 付款事务内登记待履约记录，提交后执行可重试的样例履约。
- `seed-governance` · 保留默认安装的开放边界，允许订单服务随同套 Mosaic 部署显式启停。

## Impact

- `packages/order-service`、新契约包、工作区依赖、订单库初始化和镜像构建。
- Mosaic 服务目录、三种 Gateway 入口、现有身份和授权机制、嵌入式订单管理页、可选部署配置及其文档。
- 本变更接替 `extract-order-service`，复用已验证的服务骨架，按自己的首期场景验收。Paddle 沙箱证据可供后续渠道使用。 [前期拆分记录](../../extract-order-service/tasks.md) · [沙箱原型验收](../2026-12-16-add-commerce-paddle-payments/verification.md)
