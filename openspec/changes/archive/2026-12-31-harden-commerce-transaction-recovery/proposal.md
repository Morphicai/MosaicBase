# Proposal

## Why

多域名入口已归档，Paddle Sandbox 已覆盖同页和托管付款、退款与固定月付首购。当前内置 Paddle 收款与通知仍限 Sandbox，生产销售只允许 Live，且外部创建结果未知、退款先于履约到达、门店迁域等情形还缺少可重复的运营处置流程。

## What Changes

- **P0，仅针对计划使用内置 Paddle Live 的部署。** Mosaic 提供适配器，部署方自备商户账号、凭据、执行域与通知配置，自主决定启售。让一次性购买、通知、查证和退款按照该连接配置生效。项目用隔离契约测试及 Sandbox 回归验收，真实交易由商户按需单独验证。
- **P1，首批业务接入前。** 让运营按账龄定位待核付款和退款，区分补查不完整与明确失败。提供可重放的 SDK 消费示例，验证退款先到、重复交付及进程中断。
- **P1，入口变更前。** 为 Commerce V2 纳管和店铺路径移交提供只读影响预检，识别已有身份、权限差异和在途恢复地址。两种变更可以独立进行。
- **P2，按实测决定。** 先测通知积压、恢复时间和 SQLite 等待，达到业务目标即可结束性能评估。

## Capabilities

### New Capabilities

沿用现有 Commerce 能力边界。

### Modified Capabilities

- `commerce-provider-integration` 统一环境与动作能力，明确商户自配的 Paddle 一次性交易如何生效和停用。
- `commerce-admin-workspace` 提供跨原单的待核清单、证据完整性和受控处置记录。
- `commerce-transaction-sdk` 提供履约与退款独立消费、乱序恢复的参考行为。
- `commerce-app-management` 在纳管和移交前展示差异、依赖与失效条件。

## Impact

涉及 Order Service、内置 Paddle 适配器、Commerce Admin、Core 服务与域名审批、服务端 SDK 示例和验收脚本。复用现有订单、支付槽、退款、交接游标及 Gateway 授权。已归档行为见[统一结账](../2026-12-29-unify-commerce-checkout-api/tasks.md)、[固定月付](../2026-12-30-add-commerce-paddle-subscriptions/tasks.md)和[入口治理](../2026-12-31-unify-mosaic-application-entries/tasks.md)。
