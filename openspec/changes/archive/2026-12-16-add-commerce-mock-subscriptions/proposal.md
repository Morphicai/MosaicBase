# Proposal

## Why

Commerce 已经能完成一次性商品的下单、Mock 付款和核单。阶段二扩展到由供应商自动续费的固定月付，验证 Mosaic 能同步订阅、账期以及每期订单的付款事实。

## What Changes

- 商品目录区分一次性商品与固定月付商品。Admin 可以创建和上架月付商品，店铺展示每期价格，买家仍先下单再确认模拟付款。
- 首购付款确认后保存本地订阅和首个已付账期，绑定供应商订阅。供应商提供扣款时间、账期、续费交易及付款尝试。每笔有效的续费交易对应一张 Mosaic 续费订单，供应商重试继续归在原单下。
- Mock 夹具从供应商侧模拟定时续费。Mosaic 按需查询并同步结果，授权管理员可补查。买家可查看有效期和申请停续，取消结果以供应商状态为准。阶段二不引入 Mosaic 扣款任务或定时轮询。
- 业务仍负责 Token 发放、消耗与回收。阶段三接入 Paddle、渠道 Webhook 和退款，业务事件投递随消费者接入另行定义。 [阶段一路线](../2026-12-16-revise-order-service-for-commerce/design.md#后续路线)

## Capabilities

### New Capabilities

- `commerce-subscriptions` · 订阅开通、账期、续费、取消和授权核查。

### Modified Capabilities

- `order-product-catalog` · 固定月付商品、目录展示及价格快照。
- `order-purchase-lifecycle` · 区分一次性、订阅首购与续费订单，按供应商交易和付款尝试核实续费事实。
- `commerce-contract` · 在独立包公开订阅、账期、供应商查询结果及扩展后的核单数据。

## Impact

- `packages/commerce-contract` 与 `packages/order-service` 的契约、订单数据库、支付确认、管理后台和 C 端测试店铺。
- 沿用订单服务镜像、可选 Compose、现有 Gateway 和身份授权。隔离验收使用空订单库与 Mock 供应商夹具。
