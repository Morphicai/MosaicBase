## Why

业务应用需要用自己的商品目录、购买页面和校验规则接入 Commerce。统一交易引擎让洁牙卡、活动商品等场景共用订单、付款核验、退款和履约交接。

## What Changes

- 提供应用级授权的服务端交易入口，接受自有商品引用、报价依据和版本化的扩展快照。
- 支持商品扩展字段的存储与授权读写，以及订单扩展字段的持久化和受控查询。
- 提供前端和服务端 SDK，复用现有支付适配及履约交接机制。
- 首轮用 Mock 验证两种业务商品沿同一接口完成交易。托管目录后续可调用同一交易核心。真实渠道、订阅扩展和动态表单另行设计。

## Capabilities

### New Capabilities

- `commerce-transaction-sdk` 业务服务接入和买家收银台调用。

### Modified Capabilities

- `order-product-catalog` 版本化商品扩展字段及历史快照。
- `order-purchase-lifecycle` 授权服务可提交自管目录交易及订单扩展快照。

## Impact

涉及订单服务、Commerce 契约、买家 SDK 和新增的服务端 SDK。复用独立 Mock、原交易退款及可恢复履约读取接口。[产品需求](../../../../docs/public-build/COMMERCE_EXTENSIBLE_TRANSACTION_REQUIREMENTS.md)
