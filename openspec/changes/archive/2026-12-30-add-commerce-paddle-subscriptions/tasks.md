# Tasks

承接原 [2026-12-29-add-commerce-paddle-checkout](../2026-12-29-add-commerce-paddle-checkout/tasks.md) 中拆出的任务 `4.1`（Paddle 固定月付订阅）。一次性 Paddle 收款、核单、履约交接与原单退款已于 2026-12-29 归档。

## 1. Paddle 订阅适配器与核单接线

- [x] 1.1 在 `@mosaic-base/commerce-provider-paddle` 与 `PaddlePaymentProvider` 中实现固定月付订阅能力：解析首购交易关联的外部订阅与首个账期、按原连接查询订阅状态与续费交易尝试、映射期末取消请求与结果，并限制渠道绑定仅放行受支持的周期。
- [x] 1.2 将 Paddle 订阅与续费通知事件（首购资料齐备前保留待核对、续费交易确认复用原单、取消安排回读）接入订单服务既有通知接收、按需补查和 `order:verify` 履约交接事务。

## 2. 回归验证与沙箱首购联验

- [x] 2.1 用 Paddle 响应夹具验证首购资料不齐、续费失败后追回、旧账期晚到、商品改绑以及期末取消与续费交错，确认三方核单（买家、Admin、`order:verify`）一致且每期最多确认一张已付单与一条履约交接。
- [x] 2.2 经正常店铺在共享 Dev 完成一笔 Paddle Sandbox 固定月付首购及期末取消，核对实收、外部订阅、首个已付账期、签名通知和「我的订阅」展示，回读 Paddle 取消生效时间并补充商户文档。保留月付演示商品。跨月行为及三端核单、履约交接沿用 2.1 的本地夹具。Admin 登录后读回与授权业务核单、交接随真实业务接入验收。 [下一轮验收](../../../../docs/public-build/COMMERCE_AND_MULTI_DOMAIN_REQUIREMENTS.md#下一轮交付与验收)

## 本地验收证据

- `paddle-fulfillment-loop.integration.spec.ts` 使用含税及外加税 Paddle 响应，涵盖首购订阅未就绪后补查、渠道改绑、续费失败后补收、旧账期晚到、同一账期重复交易拒绝、取消安排与过期事件乱序，以及期末取消实际生效。买家、Admin 与 `order:verify` 返回相同账期，已付账期各对应一张订单和一条履约交接。
- `commerce-v2-checkout.spec.ts` 验证月付首购的报价、确认、从原订单重新打开和旧版原单接入。订单服务 9 套件共 109 项通过，SQLite 和本地 PostgreSQL 迁移验证通过，Paddle 适配器、订单服务及店铺构建通过。商户配置与核单步骤见 [Order service README](../../../../packages/order-service/README.md#fixed-period-subscriptions)。

## 共享 Dev Sandbox 验收证据

- 2026-12-30 使用 `mosaic-base/order-service:main-218cc5f0`，在 Shop 子域经 `paddle-sandbox` 同页完成 `sandbox-paddle-monthly-accept` 首购。「我的订阅」显示月付订阅有效及首期已付有效期。Paddle 实际绑定的 Price 为 `pri_…k6r2n7`，每月一次、无试用，按买家地区计税。Mosaic 原单 `4dbcbaf8-…-3fc4359` 为 `paid`，Paddle 交易 `txn_…59ws09c` 为 `completed`，实收 USD 10.88（小计 USD 9.99、税 USD 0.89）。外部订阅 `sub_…778r0sx` 的首期起止为 2026-12-30 02:11:41.979 至 2027-01-30 02:11:41.979 UTC，Paddle 与 Mosaic 一致（Mosaic 保留毫秒精度）。
- 买家已执行期末取消。Paddle 回读 `scheduled_change.action=cancel`，生效时间为 2027-01-30 02:11:41.979 UTC，无下次扣款排期。Mosaic 已同步取消安排并保留原已付账期。该单 5 条相关签名通知均为 `verified`。沙箱商品继续上架，供后续共享 Dev 演示。
- 结案范围以共享 Dev 的买家交易和 Paddle 回读为准。共享 Dev Admin 登录后读回、授权业务核单及履约交接留待真实接入验收。此次 `demo` 原单未绑定履约服务，按设计未产生交接。2026-12-30 重跑本地 `paddle-fulfillment-loop.integration.spec.ts`，8 项通过，覆盖三端核单、交接、续费和取消。
