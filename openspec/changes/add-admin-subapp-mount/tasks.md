## 1. 服务入口和宿主

- [ ] 1.1 扩展服务入口配置、审核与激活，保留现有 iframe 默认行为和显式回退。
- [ ] 1.2 实现 ESMApp 片段请求、操作员授权代理、协议与资源校验及失败恢复。
- [ ] 1.3 接通深链接、历史导航、工作区激活及卸载，接入共享主题变量、片段 locale 与 `overlayRoot`。

- [x] 1.4 验证中文深色 SSR、语言切换、Dialog 内 Select、主题即时更新，以及焦点和滚动锁清理。

## 2. 履约应用试点

- [x] 2.1 为 Commerce 订单列表和详情履约区块增加 SSR 与浏览器入口，复用业务页面、数据和 API。
- [x] 2.2 使用同一条履约记录验证 iframe → ESMApp → iframe，覆盖首屏、刷新、历史、弹层、已有重试履约、结果读回、操作员审计、只读账号、权限撤销及跨 App 和代理越界拒绝。
- [ ] 2.3 在本地 Admin 和 Gateway 验证故障恢复及独立版本 A → B → A，验证旧标签页的配套资产和兼容 API，并用最小第二应用验证仅通过登记接入。记录接入步骤与验收证据。


- [x] 2.4 在替换完整 Commerce 入口前验证商品目录、渠道、应用设置及应用切换与原入口功能一致。
- [x] 2.5 让宿主管理 Commerce 标题、Header、菜单和内容间距上下文，Commerce 移除重复全局导航并统一页面容器。
- [x] 2.6 为商品目录实现商品、分类、订阅组三个 Tab，并将分类、订阅组、商品编辑、渠道配置和买家预览迁移到共享 Dialog。
- [x] 2.7 为 App、商品、订单和详情请求补齐布局匹配骨架屏及结构化错误和重试，分别验证 fragment 404 与业务 API 404。

## 本地履约后台验收

- 在原 Compose 体验实例验证订单 `49d18bb6-cc96-40fa-b78c-ecb40852f456`。ESMApp 订单列表可打开履约详情并刷新，中文履约区块出现在初始 HTML。日期弹层挂到宿主工作区外，并可用 Esc 关闭。切换宿主主题时详情保持可用，切换语言后原链接不变且详情更新为对应文案。同一深链接切回 iframe 后仍可查看原履约记录。
- Admin 的授权代理返回订单列表，拒绝超出试点范围的路径和来源不匹配的写请求。订单集成测试验证已有履约重试在并发时只记一条成功事件，并关联操作员。
- 原试点通过 `MOSAIC_ORDER_WORKSPACE_PREVIEW=esmapp` 启用。当前 Commerce 默认进入 ESMApp，隔离验收可在 Admin 容器显式配置 `MOSAIC_ORDER_WORKSPACE_PREVIEW=iframe` 验证原单读回。

## Commerce 正式入口验收

- 使用独立 Compose、短期测试账号及 Mock 订单。Admin 候选镜像 ID 为 `ce0b40a321ee`，订单服务候选镜像 ID 为 `8946121aeb78`。回归入口为 `MOSAIC_COMMERCE_TEST_ADMIN_WORKSPACE=true pnpm --filter @mosaic-base/order-service verify:closed-loop`，运行前通过验收镜像变量指定对应候选制品。
- 隔离项目 `commerce-check-0dd5c7a7` 验证了中文深色首屏、语言切换、运营重试、只读与撤权后的写入拒绝、同源与跨 App 边界。夹具只在临时库中阻断首次履约，保留已支付的 Mock 原单。重试只产生一条履约成功事件，事件关联实际操作员。商品侧通过 App 与目录请求重试、分类保存、渠道复核、嵌套 Select、弹层主题即时更新、焦点恢复和滚动锁清理。
- 支付连接详情、核验和跳转到 Services 通过。只有应用设置权限的账号可从 Commerce 菜单进入设置，Market 停售设置保存后刷新读回。通过界面从 Demo 切到 Market 后，商品列表、页面刷新及侧栏导航均保持 Market 范围。密集联验曾触发 Core 的鉴权限频，脚本沿用既有鉴权窗口分阶段运行。
- 未知片段地址和业务订单 404 可区分。真实原单详情遭遇一次模拟的业务 404 后，点击重试可以读回履约凭据。切回 iframe 后在同一链接读回同一凭据，验收脚本成功退出并清理隔离实例。Admin 141 项测试、订单服务 77 项测试及生产构建通过。

## 3. 简化管理请求与导航

- [ ] 3.1 核对通用 Admin 管理入口并复用现有网关授权，按业务读写、跨 App 拒绝、CSRF 与审计验收后移除专用代理。
- [x] 3.2 建立 `/commerce` 挂载和旧深链转换，检查路由冲突，并实测子路由切换、直接访问、刷新、前进后退与实例复用。

## 复用既有验收

- 2.5、2.6 的实现已由 Admin 宿主布局及 Commerce 工作区接入。商品目录同时包含商品类型入口，分类、订阅组、商品编辑、渠道配置和买家预览使用共享弹窗。[宿主布局](../../../packages/mosaic-admin/src/components/order-workspace.tsx) · [Commerce 工作区](../../../packages/order-service/admin-app/src/main.jsx)。
- 3.2 复用 beta.12 浏览器证据及集成回归，覆盖 Next 侧栏、旧链接、刷新、前进后退、App 上下文和工作区实例复用。P4 另验证了两个 App 的受限预览权限与字段定位。[集成历史](../../../docs/ESMAPP_COMMERCE_INTEGRATION_TIMELINE.md#beta12-恢复-nextjs-原生侧栏导航) · [P4 验收](../archive/2026-12-24-add-commerce-product-content/tasks.md#交接验收对照)。
- 首期加载问题记录为 [上游问题草案](../../../docs/ESMAPP_ISSUE_COMMERCE_LOADING.md)。通用服务登记、配置审核、独立发布和第二个应用仍按剩余任务验收。
