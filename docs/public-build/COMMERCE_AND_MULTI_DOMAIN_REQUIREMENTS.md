# Mosaic Commerce 与 Portal 多域名需求入口

## Commerce

Commerce 随 Mosaic 交付，使用独立订单镜像与 Gateway。已有交易服务、买家与服务端 SDK、主站托管收银台。见 [Commerce 交易需求](COMMERCE_EXTENSIBLE_TRANSACTION_REQUIREMENTS.md) 和 [托管收银台验收](../../openspec/changes/archive/2026-12-27-add-commerce-unified-checkout/tasks.md)。

一次性购买的统一 Checkout API 已完成实施、共享 Dev 验收并归档。主站可只接 SDK，官方弹窗与独立页面共享同一笔购买。 [归档需求](../../openspec/changes/archive/2026-12-29-unify-commerce-checkout-api/proposal.md) · [技术方案](../../openspec/changes/archive/2026-12-29-unify-commerce-checkout-api/design.md) · [交互报告](COMMERCE_UNIFIED_CHECKOUT_SDK_REPORT.html)

已有设计与验收参考。 [内置 Commerce 设计](COMMERCE_BUILT_IN_DESIGN.md) · [供应商服务与 MF 接入](COMMERCE_PROVIDER_MF_DESIGN.md) · [Mock 验收](../../openspec/changes/archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md)

## 同一 Portal 挂载多域名

部署方完成 DNS 和 HTTPS，把多个域名的请求送入同一个 Portal。Mosaic Base 在已有路径分发前添加域名映射。管理员可配置或批准每个域的默认应用、子路由和跳转，目标引用已登记的页面入口。首轮先验证直接复用原有子路由，再验证子域根路径映射。测试覆盖同父域的多个子域、不同根域、资源归属、同域冲突、单域停用和回滚。Morphix Dev 已通过 Blog 和 Shop 两域的根映射、公开资源、单域停用及恢复验收。

[多域名设计定稿与验收](PORTAL_MULTI_DOMAIN_DESIGN_REPORT.html) · [OpenSpec 变更](../../openspec/changes/archive/2026-12-26-add-portal-domain-mappings/proposal.md) · [共享 Dev 验收](../../openspec/changes/archive/2026-12-26-add-portal-domain-mappings/tasks.md#2026-12-26-共享-dev-验收) · [当前页面命名空间规范](../../openspec/specs/c-end-page-namespace/spec.md)

共享 Dev 已启用首选入口与统一品牌导航。Blog 和 Shop 从站点菜单直达各自子域，点品牌回主站。Shop 子域已验证跨站登录、Sandbox 收款和查单。旧书签按需迁移。 [多站点导航与统一登录实施方案](PORTAL_MULTI_SITE_AUTH_DESIGN_REPORT.html)

## 下一轮交付与验收

本轮交付 Mosaic Base 通用能力，用 Mosaic Notes 验证第二个 Admin ESMApp，用共享 Dev 验证多域名 Phase 2，再用 Paddle Sandbox 验证固定月付。Admin ESMApp 优先开发，临时域验收准备和 Paddle 月付可独立推进。一次性交易、Shop 子域登录、统一收银台和已批准退款沿用既有证据。独立官网、Morphix 业务交付和独立 Commerce UI 包后置。Mosaic 负责核单及履约交接，发券与权益发放由消费应用负责。

### 1. 通用 Admin ESMApp

**现状。** Mosaic Notes 已通过本地生产模式浏览器验收。Commerce 改用共用管理代理，并在隔离镜像中验证业务读写、审计和回退。共享 Dev 候选仍待联验。

**交付。** 通过部署控制面建立可信第一方 Notes 候选。应用提供 ESMApp 片段、浏览器入口和版本化资产。超管在审核指定部署入口时明确授权同源代码执行。服务级信任和能力授权沿用各自审批。Admin 按已审核目录挂载，复用宿主管理网关、入口权限、导航及布局。接入第二个应用时无需为它新增 Admin 路由或代理分支。普通发现及尚未获得同源代码授权的入口沿用受限 iframe 流程。 [Admin ESMApp 方案](../../openspec/changes/add-admin-subapp-mount/design.md) · [实施任务](../../openspec/changes/add-admin-subapp-mount/tasks.md)

- [x] **接入与交互，本地。** 从受信部署、审批到后台菜单打开 Notes。验证服务端首屏、同页激活、编辑发布与刷新读回、直开深链、前进后退、主题语言和嵌套弹层。360px 下检查实际业务区、加载态和嵌套弹层是否超出可用宽度，整页无横向溢出。片段、协议或资产失败时宿主菜单可用，重试可恢复，离开时清理弹层、焦点和请求。
- [x] **权限，本地。** 未获入口授权时不请求片段。只读、打开页面后撤回写权限、跨应用访问或写请求来源不符时拒绝操作，记录保持原状态。片段、初始化数据及 API 遵守同一数据范围。成功写入的审计关联实际操作员与记录。
- [x] **回退，本地。** 固定 Admin 制品，在同一登记入口将 Notes 独立发布 A → B → A。新页面加载当前版本，已打开的 A、B 标签页在兼容窗口内分别请求尚未加载的配套资产并调用兼容 API。另行验收显式切回已审核 iframe，保留原 URL、菜单和权限，并记录操作人及时间。
- [x] **Commerce 回归，本地。** 在实际 Admin 和 Gateway 验证订单及履约详情、商品目录、支付连接、应用设置、应用切换和旧深链，覆盖读写、业务错误及审计。共用代理回归通过，专用代理已移除。 [本地验收证据](../../openspec/changes/add-admin-subapp-mount/tasks.md#通用入口本地验收)
- [ ] **共享 Dev 联验。** 用同一套候选制品验证 Notes 审批、读写与撤权、独立版本回退及 Commerce 入口。留存制品版本、审批及审计记录，停用或移除临时应用和权限。

### 2. 多域名 Phase 2 的共享 Dev 实操

**现状。** `58033a77` 已实现并归档，随 `5524affd` 部署到共享 Dev。数据库迁移、主站与 Blog/Shop 深链、跨域导航和匿名边界已通过，相关本地回归 20 项通过。已获准复用 `checkout-source.dev.morphix.app` 完成治理验收。HTTPS 校验通过，首页和 `/orders` 均返回 200，`/oauth/consent` 返回 404。主站、Blog 和 Shop 的首页均返回 200。发布前读回旧版本及站点身份登记，恢复域名规则后按原参数恢复站点身份并复测。 [Phase 2 归档](../../openspec/changes/archive/2026-12-29-extend-portal-domain-mappings/tasks.md) · [页面与域名规范](../../openspec/specs/c-end-page-namespace/spec.md)

- [ ] **准备与发布。** 部署方让一个临时 HTTPS 域进入共享 Dev 的同一 Portal。使用隔离测试应用和非敏感数据，先记录未挂载结果以及主站、Blog、Shop 基线。应用提交自有页面挂载申请，获准后回读挂载结果。整域高级规则由有域名管理权限的管理员预览并发布。分别验证待审申请和未发布修改对公网无效，记录操作者、时间和生效版本。
- [ ] **挂载与资产。** 验证含安全 `.`、`_` 的静态路径，精确挂载只命中声明路径，子路径按同域后续规则处理。`mapped-only` 应用只从获批域提供服务，主域路由、菜单、别名及首选链接不暴露该入口。验证显式挂载优先于同路径的共享站点资源，以及 `sharedSiteAssets: false` 确实关闭共享资源拦截。
- [ ] **API 与协议委派。** `publicApis` 只放行已批准路径和方法，覆盖静态、参数及前缀匹配与未授权方法、路径的拒绝。确认站点身份受保护路由优先裁决，公开转发剥离会话凭据和上游 `Set-Cookie`，响应 `private, no-store`，拒绝升级。批准域仅委派 `GET/HEAD /oauth/consent`，其他方法、保留 OAuth 路径和未批准域不得到达测试应用。主站 OAuth 行为与发布前一致。
- [ ] **撤回与结案。** 先验证停用映射规则时原路径显示该映射不可用，发布移除规则的版本后才恢复同域匹配。发布后访问同一批页面与资源，留下可核对的响应基线。停用临时 Host 后在 DNS 和 TLS 仍有效时重测同一批 URL，确认未挂载、无旧缓存命中、无主站回退。复用旧域时恢复原映射与站点身份登记，复测原入口和登录。检查主站、Blog、Shop 健康，再清理临时应用和本轮新增配置。记录实际请求、响应、版本和清理结果后结案。

### 3. Paddle 固定月付

**现状。** 一次性 Sandbox 交易已闭环，订单服务的订阅模型由 Mock 验证。Paddle 固定月付已接通首购、续费和期末取消，并通过本地供应商响应夹具。共享 Dev Sandbox 首购及期末取消仍待联验。每月一付的周期由 Paddle Price 决定。Paddle 负责扣款排期与重试，Mosaic 通过原连接核实实收与 UTC 账期。 [月付 OpenSpec](../../openspec/changes/add-commerce-paddle-subscriptions/proposal.md) · [实施任务](../../openspec/changes/add-commerce-paddle-subscriptions/tasks.md)

- [x] **接线。** 复用 Paddle 适配器、统一 Checkout API、通知收件箱和订阅事务。支持绑定每月一次的循环价格、首购原订单关联外部订阅及首期、续费交易回读与期末取消。代码按原连接核对月付 Price 和 `transaction.read`、`subscription.read`、`subscription.write`，并通过签名通知收件箱处理订阅与续费事件。 [Paddle 读取订阅](https://developer.paddle.com/api-reference/subscriptions/get-subscription/) · [取消订阅](https://developer.paddle.com/api-reference/subscriptions/cancel-subscription/) · [查询交易](https://developer.paddle.com/api-reference/transactions/list-transactions/) · [通知事件](https://developer.paddle.com/webhooks/)
- [x] **本地夹具。** 覆盖首购资料不齐后补查、续费失败后追回、通知重放与乱序、旧账期晚到、商品改绑、取消与续费交错及同步失败重试。按原连接与原条款核对，未确认实收不得延长已付期。每个已付账期最多一张已付单和一条履约交接，旧结果不得覆盖新状态。买家、Admin 和带 `order:verify` 的业务端在授权范围内读到同一账期。
- [ ] **共享 Dev Sandbox。** 先确认实际连接具备所需权限、已订阅签名通知并提供无试用的月付测试 Price。从正常店铺买一笔月付测试商品，回读原单、`completed` 交易、实付金额和币种、外部订阅、首个已付账期、已核验通知及履约交接。通过买家入口确认期末取消，回读 Paddle 的取消安排与生效时间，买家与 Admin 保留原已付区间。跨月续费和期末状态变化以本地夹具覆盖，不等待真实账期到期。记录制品和脱敏标识，确认测试订阅已安排取消，撤下临时测试商品并补充商户核单与取消说明。

### 复用证据与结案

Shop 子域 Sandbox 原单 `45e386e8-45c9-40e0-8034-0a480734e222` 实付 USD 7.62，部分退款 USD 2.00。共享 Dev 订单库只读回查已确认退款 `approved`、Paddle 通知 `verified`，处理时间为 `2026-12-27T06:00:10.090Z`。旧验收记录的待审核是当时的状态。该单已结案，无需重做收款或退款。 [原交易操作记录](../../openspec/changes/archive/2026-12-27-implement-portal-site-navigation/tasks.md#shop-子站首次支付)

两项开发按各自 OpenSpec 勾销任务，Phase 2 的新增证据回链到本页。记录每项验收的提交或镜像版本、环境、脱敏对象、实际结果与清理状态。只有要求的共享 Dev 或 Sandbox 证据齐全才关闭对应事项。

## 历史资料

独立 Paddle Provider 的旧方案、原实施清单和沙箱验收详见 [原型归档](../../openspec/changes/archive/2026-12-16-add-commerce-paddle-payments/verification.md)。
