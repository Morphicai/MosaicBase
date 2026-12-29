# Proposal

## Why

Paddle 一次性购买、签名通知核单、业务履约交接和原单退款已在 [2026-12-29-add-commerce-paddle-checkout](../archive/2026-12-29-add-commerce-paddle-checkout/tasks.md) 完成闭环并归档。Mock 固定周期订阅（月付、季付、年付）、互斥订阅组和期末取消也已同步到现行主规范。本变更承接原计划中后置的任务 `4.1`，专门将 Paddle 固定月付的首购绑定、自动续费同步与期末取消接入既有订阅模型。

## What Changes

- 在 `PaddlePaymentProvider` 与 `@mosaic-base/commerce-provider-paddle` 中声明并实现固定月付订阅能力（首购绑定外部订阅与首个账期、查询订阅状态与下次扣款时间、同步续费交易与付款尝试、执行期末取消）。
- 复用订单服务既有订阅模型、互斥订阅组占位、原子入账事务、签名通知核单、`order:verify` 履约交接和退款变化游标，由 Paddle 负责排期、自动扣款与失败重试。
- 允许经授权的运营在 Admin 为订阅商品绑定 Paddle 固定月付销售方案，并在「我的订阅」、Admin 与 Internal 核单中统一展示实际支付模式与账期。

## Capabilities

### New Capabilities

- 无。

### Modified Capabilities

- `commerce-subscriptions` · 将 Paddle 固定月付的首购绑定、常规续费同步和期末取消接入既有订阅模型。
- `commerce-provider-webhooks` · 扩展 Paddle 通知入口对 `subscription.*` 订阅与续费事件的验签接收和按原连接补查。

## Impact

- 涉及 `packages/commerce-provider-paddle`、`packages/order-service`（`PaddlePaymentProvider`、通知路由、订阅同步）以及 Sandbox 固定月付首购联验。
- 订阅升降级、按量计费、试用期与跨渠道迁移仍不属于本变更范围。
