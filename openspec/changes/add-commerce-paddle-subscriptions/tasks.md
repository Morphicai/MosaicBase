# Tasks

承接原 [2026-12-29-add-commerce-paddle-checkout](../archive/2026-12-29-add-commerce-paddle-checkout/tasks.md) 中拆出的任务 `4.1`（Paddle 固定月付订阅）。一次性 Paddle 收款、核单、履约交接与原单退款已于 2026-12-29 归档。

## 1. Paddle 订阅适配器与核单接线

- [ ] 1.1 在 `@mosaic-base/commerce-provider-paddle` 与 `PaddlePaymentProvider` 中实现固定月付订阅能力：解析首购交易关联的外部订阅与首个账期、按原连接查询订阅状态与续费交易尝试、映射期末取消请求与结果，并限制渠道绑定仅放行受支持的周期。
- [ ] 1.2 将 Paddle 订阅与续费通知事件（首购资料齐备前保留待核对、续费交易确认复用原单、取消安排回读）接入订单服务既有通知接收、按需补查和 `order:verify` 履约交接事务。

## 2. 回归验证与沙箱首购联验

- [ ] 2.1 用 Paddle 响应夹具验证首购资料不齐、续费失败后追回、旧账期晚到、商品改绑以及期末取消与续费交错，确认三方核单（买家、Admin、`order:verify`）一致且每期最多确认一张已付单与一条履约交接。
- [ ] 2.2 经正常店铺与 Admin 入口在共享 Dev 完成一笔 Paddle Sandbox 固定月付首购与期末取消验收，核对原交易、外部订阅、首个已付账期及「我的订阅」展示，并补充商户按原账期核单与取消文档。
