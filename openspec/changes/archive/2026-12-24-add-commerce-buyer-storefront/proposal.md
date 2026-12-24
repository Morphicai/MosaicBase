# Proposal

## Why

Commerce 已通过独立 Mock 跑通订单、支付和管理后台。目前买家通过 API 路由打开验收店铺，业务应用还缺少可直接复用的购买 SDK，以及适合正式展示 Mosaic 支付能力的站点页面。

## What Changes

- 提供独立的 Commerce 买家 SDK。Mosaic 页面通过 Shell 加载浏览器能力，统一读取商品与报价、创建订单、发起结账、恢复原单并查询结果。
- 增加正式买家店铺与原单页面。支持从业务付费墙直达指定商品，首期以 Token 包和另一件订阅类商品演示统一的购买流程。
- 店铺继承站点品牌、导航、主题和语言，复用 Mosaic C 端组件与样式。以桌面、移动端、深浅主题及实际购买交互作为演示验收标准。
- 同一个 Commerce 服务和镜像承载 Portal 页面入口、买家 API 和既有 Admin 工作区。页面货架、后台操作和服务间核单分别沿各自入口授权。
- 复用独立 Mock 验收。页面分别展示付款确认和交付进度，Mock 明示模拟模式。真实支付供应商适配由现有独立变更推进。 [Paddle 接入计划](../../add-commerce-paddle-checkout/tasks.md)

## Capabilities

### New Capabilities

- `commerce-buyer-sdk` — 供业务页面复用的买家购买接口、结账与原单恢复。
- `commerce-storefront` — Portal 店铺入口、品牌与主题、商品购买和结果展示。

### Modified Capabilities

继续使用现有商品、订单、订阅、履约和供应商契约。

## Impact

- 涉及买家 SDK 包和 Browser MF 发行、订单服务的店铺前端制品与页面路由，以及同源买家 API 的消费方式。
- 使用站点现有的品牌、导航、语言、主题和登录能力。继续以 Commerce 作为报价与订单来源，业务服务负责具体权益，首期验收只使用样例交付与隔离测试交接。
- 增加正式入口的浏览器联验和跨应用 SDK 消费示例，可复用现有本地 Compose、Admin 和 Internal 验收入口。 [现有 Commerce 验收](../../../../packages/order-service/README.md#verification)
