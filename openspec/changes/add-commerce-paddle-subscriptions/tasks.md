# Tasks

承接原 [2026-12-29-add-commerce-paddle-checkout](../archive/2026-12-29-add-commerce-paddle-checkout/tasks.md) 中拆出的任务 `4.1`（Paddle 固定月付订阅）。一次性 Paddle 收款、核单、履约交接与原单退款已于 2026-12-29 归档。

## 1. Paddle 订阅适配器与核单接线

- [x] 1.1 在 `@mosaic-base/commerce-provider-paddle` 与 `PaddlePaymentProvider` 中实现固定月付订阅能力：解析首购交易关联的外部订阅与首个账期、按原连接查询订阅状态与续费交易尝试、映射期末取消请求与结果，并限制渠道绑定仅放行受支持的周期。
- [x] 1.2 将 Paddle 订阅与续费通知事件（首购资料齐备前保留待核对、续费交易确认复用原单、取消安排回读）接入订单服务既有通知接收、按需补查和 `order:verify` 履约交接事务。

## 2. 回归验证与沙箱首购联验

- [x] 2.1 用 Paddle 响应夹具验证首购资料不齐、续费失败后追回、旧账期晚到、商品改绑以及期末取消与续费交错，确认三方核单（买家、Admin、`order:verify`）一致且每期最多确认一张已付单与一条履约交接。
- [ ] 2.2 经正常店铺、Admin 和业务核单入口在共享 Dev 完成一笔 Paddle Sandbox 固定月付首购及期末取消安排验收，核对原交易实收、外部订阅、首个已付账期、履约交接、已核验通知及「我的订阅」展示。回读供应商的取消生效时间，撤下测试商品并补充商户按原账期核单与取消文档。跨月行为按 2.1 的夹具验证。 [下一轮验收](../../../docs/public-build/COMMERCE_AND_MULTI_DOMAIN_REQUIREMENTS.md#下一轮交付与验收)

## 本地验收证据

- `paddle-fulfillment-loop.integration.spec.ts` 使用含税及外加税 Paddle 响应，涵盖首购订阅未就绪后补查、渠道改绑、续费失败后补收、旧账期晚到、同一账期重复交易拒绝、取消安排与过期事件乱序，以及期末取消实际生效。买家、Admin 与 `order:verify` 返回相同账期，已付账期各对应一张订单和一条履约交接。
- `commerce-v2-checkout.spec.ts` 验证月付首购的报价、确认、从原订单重新打开和旧版原单接入。订单服务 9 套件共 109 项通过，SQLite 和本地 PostgreSQL 迁移验证通过，Paddle 适配器、订单服务及店铺构建通过。商户配置与核单步骤见 [Order service README](../../../packages/order-service/README.md#fixed-period-subscriptions)。
- 共享 Dev 仍需核实实际 Sandbox 的月付 Price、原连接权限与签名通知配置，并执行一次店铺首购及期末取消。
