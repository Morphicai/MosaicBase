# Proposal

## Why

独立 Mock 已验证支付、退款与订阅。Commerce 后台需要把供应商接入、商品发布和原单售后串起来，让运维、运营及供应商开发者通过业务入口完成操作和查错。

## What Changes

- 在现有 iframe 工作区采用 Mosaic 的组件与主题，完善供应商与连接、商品、订单和售后视图。首个交付切片是可分页筛选的订单列表和可直达的原单详情。
- 复用 Services 的应用登记、发行和授权。在 Commerce 展示连接能力、商户和环境、启售核验、实载版本及事件诊断，支持暂停新购后继续核查存量订单。
- 完善商品与供应商价格绑定、上架结果、支付和履约时间线、原单退款恢复以及订阅同步。授权客服可在确认后发起期末取消，由原供应商确认生效安排。
- 用独立 Mock 从登记、核验到商品购买、履约交接、退款和月付跑通一次后台验收。后台同页微前端与 Paddle 真实支付各有后续计划。 [后台路线图](../../../docs/public-build/COMMERCE_ADMIN_ROADMAP.md)

## Capabilities

### New Capabilities

- `commerce-admin-workspace` — 规定后台入口、角色权限、连接与商品配置、订单查询、售后、诊断及闭环验收。

### Modified Capabilities

- `order-refunds` — 明确按原申请恢复中断退款，以及额度占用和只读补查的边界。
- `commerce-subscriptions` — 增加授权运营的期末取消操作，复用原订阅查证。

## Impact

- 主要涉及 `packages/order-service/admin-app`、订单服务的 Admin API、操作审计、供应商连接诊断及本地 Compose 验收。入口继续沿用平台服务目录、Admin Gateway 和 iframe 握手。
- Mock 供应商继续提供独立的交易和目录事实。业务服务通过 Internal 接口读取交付和退款变化，并负责自己的权益。 [独立 Mock 验收](../archive/2026-12-16-add-commerce-provider-mf-loop/tasks.md#验收证据)
