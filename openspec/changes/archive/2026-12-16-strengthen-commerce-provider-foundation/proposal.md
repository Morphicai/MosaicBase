# Proposal

## Why

现有 Mock 已跑通一次性购买、固定月付和原单退款。下一阶段集中用 Mock 梳理并验证异步回执、状态不确定、订阅账期和退款审批。完备的业务规则和验收场景将作为后续接入供应商的依据。

## What Changes

- 继续使用 Mock 作为本阶段支付适配器，完善报价、原单购买、按连接分发以及统一客户端结账。
- 用受控的 Mock 场景走完整的订单、签名通知、主动查证、履约和异步退款。保留现有同步模拟购买流程。
- 用现有 Mock 作为参考实现维护独立契约。两种定价来源、连接隔离及能力差异用 Mock 连接和本地响应夹具模拟。
- 在本地 Gateway、买家店铺、Admin 和 Internal 接口统一验收。验收后再安排第二个独立样例、供应商接入指南验证和真实供应商接入。

## Capabilities

### New Capabilities

- `commerce-provider-integration` · 独立适配器接入、共用结账入口、异步核单与本地参考验证。

## Impact

- 涉及独立契约、既有 Mock 适配器、订单服务、统一购买客户端、现有 Commerce 店铺、Admin 及本地 Compose 验收。
- Commerce 继续以 Mosaic 内置订单服务交付。服务按构建时安装的适配器提供连接，管理员可在运行时配置和启停这些连接。
- Paddle 接入另有实施清单，在本地底座验收后再启动。 [Paddle 后续变更](../../add-commerce-paddle-checkout/tasks.md)
