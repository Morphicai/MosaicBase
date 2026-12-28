# Mosaic Commerce 与 Portal 多域名需求入口

## Commerce

Commerce 随 Mosaic 交付，使用独立订单镜像与 Gateway。已有交易服务、买家与服务端 SDK、主站托管收银台。见 [Commerce 交易需求](COMMERCE_EXTENSIBLE_TRANSACTION_REQUIREMENTS.md) 和 [托管收银台验收](../../openspec/changes/archive/2026-12-27-add-commerce-unified-checkout/tasks.md)。

一次性购买的统一 Checkout API 已完成实施、共享 Dev 验收并归档。主站可只接 SDK，官方弹窗与独立页面共享同一笔购买。 [归档需求](../../openspec/changes/archive/2026-12-29-unify-commerce-checkout-api/proposal.md) · [技术方案](../../openspec/changes/archive/2026-12-29-unify-commerce-checkout-api/design.md) · [交互报告](COMMERCE_UNIFIED_CHECKOUT_SDK_REPORT.html)

已有设计与验收参考。 [内置 Commerce 设计](COMMERCE_BUILT_IN_DESIGN.md) · [供应商服务与 MF 接入](COMMERCE_PROVIDER_MF_DESIGN.md) · [Mock 验收](../../openspec/changes/archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md)

## 同一 Portal 挂载多域名

部署方完成 DNS 和 HTTPS，把多个域名的请求送入同一个 Portal。Mosaic Base 在已有路径分发前添加域名映射。管理员可配置或批准每个域的默认应用、子路由和跳转，目标引用已登记的页面入口。首轮先验证直接复用原有子路由，再验证子域根路径映射。测试覆盖同父域的多个子域、不同根域、资源归属、同域冲突、单域停用和回滚。Morphix Dev 已通过 Blog 和 Shop 两域的根映射、公开资源、单域停用及恢复验收。

[多域名设计定稿与验收](PORTAL_MULTI_DOMAIN_DESIGN_REPORT.html) · [OpenSpec 变更](../../openspec/changes/archive/2026-12-26-add-portal-domain-mappings/proposal.md) · [共享 Dev 验收](../../openspec/changes/archive/2026-12-26-add-portal-domain-mappings/tasks.md#2026-12-26-共享-dev-验收) · [当前页面命名空间规范](../../openspec/specs/c-end-page-namespace/spec.md)

共享 Dev 已启用首选入口与统一品牌导航。Blog 和 Shop 从站点菜单直达各自子域，点品牌回主站。Shop 子域已验证跨站登录、Sandbox 收款和查单。旧书签按需迁移。 [多站点导航与统一登录实施方案](PORTAL_MULTI_SITE_AUTH_DESIGN_REPORT.html)

## 历史资料

独立 Paddle Provider 的旧方案、原实施清单和沙箱验收详见 [原型归档](../../openspec/changes/archive/2026-12-16-add-commerce-paddle-payments/verification.md)。
