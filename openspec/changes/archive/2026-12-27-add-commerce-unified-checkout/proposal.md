## Why

业务方需要在自有域名或现有应用中发起购买，并将支付交互交给同一个受信入口。当前订单页直接加载 Paddle.js，映射站只能批准一条连接，交易开通还依赖 Shop 展示页。

## What Changes

- 在现有 order-service 挂载独立 Checkout 页面，复用 Portal Page Zone、买家会话及支付引擎。
- 支持继续原单、商品购买意向和已授权业务草稿。已确认报价固定连接，确认前可选择商品渠道。
- 同站批准多条支付连接，允许 Commerce 应用只开通 Checkout。原站、支付台、供应商和回单路由分别校验。
- 把供应商交互集中在支付台。首期用 Paddle Sandbox 和 Mock 验证，第二个真实供应商列入后续。

## Capabilities

### New Capabilities

- `commerce-checkout`

### Modified Capabilities

- `commerce-app-management`
- `c-end-page-namespace`

## Impact

Core、Server SDK、订单服务、Commerce SDK、Shop、Admin。采用可增量启用的配置，已有订单保留已记录的入口和支付连接。
