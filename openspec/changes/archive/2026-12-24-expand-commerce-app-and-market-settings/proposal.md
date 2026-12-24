## Why

Commerce 的交易引擎与两种目录接入方式已通过 Mock 验证。下一阶段让多个 Mosaic App 共享一个后台，并补齐不同语言和币种下从展示到原单对账的闭环。

## What Changes

- 管理员动态为已有 Mosaic App 开通 Commerce，配置店铺入口、身份范围、运营和服务授权。
- 托管商品支持多个语言版本和同渠道下的多个价格选项。自管目录可提交已选展示语言与交易快照。
- Commerce 或自管业务方定价时提供明确币种及金额。供应商定价时绑定外部价格引用，展示与实时报价沿用供应商查询。
- 验收两个 App 的隔离，以及 USD、JPY 本地报价和 EUR 供应商报价的 Mock 交易与原币种退款。

## Capabilities

### New Capabilities

- `commerce-app-management` 运行时开通、店铺解析和 App 授权。

### Modified Capabilities

- `order-product-catalog` 商品语言与渠道价格选项管理。
- `order-purchase-lifecycle` 按获授权 App 生成本地或供应商多币种报价及原单快照。

## Impact

涉及 Commerce 后台、应用配置存储、Gateway 店铺映射、商品目录、价格适配契约、双端 SDK 和 Mock 验收。沿用订单状态机、供应商适配和退款交接。 [产品需求](../../../../docs/public-build/COMMERCE_LOCALIZED_MULTI_APP_REQUIREMENTS.md)
