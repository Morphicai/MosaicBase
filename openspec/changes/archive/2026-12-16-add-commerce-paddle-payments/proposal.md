# Mosaic 首期支付与 Paddle 接入

> 已归档的独立 Paddle Provider 原型。当前开发以 [内置 Commerce 设计](../../../../docs/public-build/COMMERCE_BUILT_IN_DESIGN.md) 为准。 [原型与验收记录](verification.md)

## Why

Morphix 和其他 Mosaic 应用需要共享商品、订单、收款、订阅与退款能力。业务通过统一 SDK 和服务端接口完成购买闭环，按自己的规则交付功能、服务或 Token。

## What Changes

- 新增应用级商品和版本化价格，支持一次性购买和单价格月订阅。Paddle 是首个真实渠道，部署方以获准的商户账号和结账域名启用。
- 新增独立 Provider 服务协议。适配器统一结账动作、状态查询、Webhook、支付与退款状态、订阅和错误语义。平台按连接审核能力和正式取证资格，业务 SDK 复用同一接口。
- 建立从商品展示、下单、服务端确认报价、付款、返查订单到续费、关单与退款的闭环。Mosaic 核实资金及订单归属，维护账本和待发履约事件。
- 提供业务履约回执、授权查单与管理 API、异常补偿及逐笔对账。业务持有自己的权益、用量和退款规则。
- 本轮以 Paddle 官方文档确认接入路径。实现阶段先用独立 Mock Provider 验证 Mosaic 闭环，再以 Paddle 沙箱验证真实渠道行为。后续用第二个真实渠道验证协议通用性。Stripe、微信、RevenueCat、Tiun 和 Portal 多域名部署由各自变更交付。

## Capabilities

### New Capabilities

- `commerce-catalog` — 应用商品、版本化价格、渠道销售项映射与发布。
- `commerce-provider-protocol` — 可配置的独立适配服务、统一查询与事件、能力审核和可信证据。
- `commerce-web-checkout` — 买家 SDK、网页结账、报价绑定和支付尝试恢复。
- `commerce-transaction-ledger` — 资金确认、订阅账期、退款与调整。
- `commerce-fulfillment` — 业务交付单元、版本化事实和回执。
- `commerce-operations` — 授权管理 API、客服补偿、审计与对账。

### Modified Capabilities

本变更新增独立的商业 API、配置与数据边界。现有 `order-*`、`payment-provider-registry` 规范继续约束既有 order-service 路径。历史数据迁移、接口替换和流量切换另行立项。

## Impact

- 四个拟定 Package 分别交付公共契约、商业核心、Paddle 渠道实现和 C 端 SDK。Mosaic 商业服务与独立 Paddle Provider 服务各自部署，复用平台应用身份和服务授权。
- Admin 提供服务注册、收款授权、商品发布、订单查询与售后。业务可通过同一套商业 API 接入自己的后台和履约逻辑。
- 正式收款依赖商户、商品、默认付款链接及域名准入。Paddle 报价批准前不可付款、关单后旧入口失效及月付续费顺序，均以沙箱结果验收。商户实际到账以正式环境证据单独确认。
- [技术方案](../../../../docs/public-build/COMMERCE_PROVIDER_DESIGN.md) · [首期 HTML 报告](../../../../docs/public-build/PADDLE_PAYMENT_DESIGN_REPORT.html) · [需求入口](../../../../docs/public-build/COMMERCE_AND_MULTI_DOMAIN_REQUIREMENTS.md)
