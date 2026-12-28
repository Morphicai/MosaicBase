## 1. 授权与交易

- [x] 1.1 支持多连接站点授权、按范围展示报价和建单，保留单连接。
- [x] 1.2 开通独立收银台与受信回单路径，支持无 Shop 应用。
- [x] 1.3 持久化结账会话、既有付款恢复和供应商动作校验。

## 2. 业务接入

- [x] 2.1 SDK 和页面支持继续原单、商品选择渠道、授权草稿确认，接通 Shop。
- [x] 2.2 验证多渠道、换账号、撤权、幂等、付款丢失恢复和交易边界。
- [x] 2.3 通过实际浏览器验收独立 Mock、Shop 和自建业务入口。
- [x] 2.4 使用未登记 Paddle 的来源站和批准的收银台完成真实 Sandbox 原单验收。

## 验收依据

- 2026-12-27，Core 的 commerce-checkout-authorization.sqlite 覆盖单资源、多资源、主域与自建站的回单归属、入口覆盖和撤权。Admin 的开通用例覆盖已有店铺、独立开通和复用。Server SDK 校验 Gateway 签名的资源集合。
- 订单服务 6 组共 88 项通过。commerce.integration 覆盖三选二、拒绝旧报价、并发确认与支付、过期后原单补查、切换身份、受信外跳、业务定价与旧版 Mock 连接权限。隔离 SQLite 含旧应用和报价记录，迁移 17 → 18 → 17 两次保留原数据。
- 买家 SDK 9 项、Paddle 适配包 6 项通过。Paddle 跨站创建响应丢失、签名通知恢复、重复打开、首次发放与实收核验使用本地供应商夹具。真实 Sandbox 仍单独验收。
- 隔离 Compose 与 Edge 使用真实 Portal、Core、Commerce、Admin 和独立 Mock。Shop 刷新后复用 6 USD 原付款。自建业务通过 commerce.buyer 选择渠道，从 6 USD 切至 8 USD 再确认。无店铺应用使用服务端草稿 6.50 USD，在同一订单取消并重试，仅一次成功。自建业务入口和回单 HTML 使用测试页面，查单通过真实 API。
- 独立 HTTPS 浏览器用例从不同根域的业务站经 OIDC 登录，前往主域收银台，从三条模拟连接中仅展示获批两条，完成后返回原站查证同一订单。复现方式见 [订单服务说明](../../../packages/order-service/README.md#unified-checkout-for-one-time-purchases)。

- 共享 Dev 发布 `tree-6fd8c8efd8de`，Core、Admin、订单服务健康，Commerce Buyer MF 已选中新版本。`demo` 已批准主站 `/checkout`，临时来源站完成 HTTPS 和 Site Login 授权。Paddle Sandbox 已核实主域获批，`checkout-source.dev.morphix.app` 未登记，原 Default payment link 保持现状。
- 共享 Dev 真实 Paddle Sandbox 收款已完成。临时来源域发起的原单 `0c456c0f-ce8f-4943-b831-50576656f3c2` 在主域 `/checkout` 结账。Paddle 交易为 `completed`，实收 7.00 USD（小计 6.43 USD、税额 0.57 USD）。Mosaic 原单为 `paid`，唯一付款为 `succeeded`，三条通知已处理，结算事件只写入一次。已验证系统生成的回单地址指向来源站同一订单且页面返回 200。
