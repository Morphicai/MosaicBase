## 1. 服务入口和宿主

- [x] 1.1 扩展服务入口配置、审核与激活，保留现有 iframe 默认行为和显式回退。
- [x] 1.2 实现 ESMApp 片段请求、操作员授权代理、协议与资源校验及失败恢复。
- [x] 1.3 接通深链接、历史导航、工作区激活及卸载，接入共享主题变量、片段 locale 与 `overlayRoot`。

- [x] 1.4 验证中文深色 SSR、语言切换、Dialog 内 Select、主题即时更新，以及焦点和滚动锁清理。

## 2. 履约应用试点

- [x] 2.1 为 Commerce 订单列表和详情履约区块增加 SSR 与浏览器入口，复用业务页面、数据和 API。
- [x] 2.2 使用同一条履约记录验证 iframe → ESMApp → iframe，覆盖首屏、刷新、历史、弹层、已有重试履约、结果读回、操作员审计、只读账号、权限撤销及跨 App 和代理越界拒绝。
- [x] 2.3 用可信第一方 Mosaic Notes 在本地 Admin 和 Gateway 验证仅通过声明审批接入、故障恢复、独立版本 A → B → A 及旧标签页按需加载对应资产和兼容 API。检查 360px 宿主及弹层布局，以同一候选在共享 Dev 复核第二应用接入、权限与回退。记录证据和清理结果。 [下一轮验收](../../../../docs/public-build/COMMERCE_AND_MULTI_DOMAIN_REQUIREMENTS.md#下一轮交付与验收)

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

- [x] 3.1 核对通用 Admin 管理入口并复用现有网关授权，按业务读写、跨 App 拒绝、CSRF 与审计验收后移除专用代理。
- [x] 3.2 建立 `/commerce` 挂载和旧深链转换，检查路由冲突，并实测子路由切换、直接访问、刷新、前进后退与实例复用。

## 复用既有验收

- 2.5、2.6 的实现已由 Admin 宿主布局及 Commerce 工作区接入。商品目录同时包含商品类型入口，分类、订阅组、商品编辑、渠道配置和买家预览使用共享弹窗。[宿主布局](../../../../packages/mosaic-admin/src/components/order-workspace.tsx) · [Commerce 工作区](../../../../packages/order-service/admin-app/src/main.jsx)。
- 3.2 复用 beta.12 浏览器证据及集成回归，覆盖 Next 侧栏、旧链接、刷新、前进后退、App 上下文和工作区实例复用。P4 另验证了两个 App 的受限预览权限与字段定位。[集成历史](../../../../docs/ESMAPP_COMMERCE_INTEGRATION_TIMELINE.md#beta12-恢复-nextjs-原生侧栏导航) · [P4 验收](../2026-12-24-add-commerce-product-content/tasks.md#交接验收对照)。
- 首期加载问题记录为 [上游问题草案](../../../../docs/ESMAPP_ISSUE_COMMERCE_LOADING.md)。通用服务登记、配置审核、独立发布和第二个应用仍按剩余任务验收。

## 通用入口本地验收

- 采用 `MOSAIC_ACCEPTANCE_APP_MANAGED=true MOSAIC_ACCEPTANCE_PHASE=app MOSAIC_ACCEPTANCE_PRODUCTION=true MOSAIC_ACCEPTANCE_COMPILED=true pnpm --filter @mosaic-base/admin test:e2e`。使用真实 Admin 生产构建与 Core Gateway，部署证明由隔离夹具注册。七项浏览器检查通过，覆盖授权前 iframe、声明审批后的读写和刷新、脚本失败后重试、360px 与弹窗焦点、下一请求撤权、A → B → A 与旧标签页资产及 API、新发布待审期显式切回 iframe 后读回原记录。Admin 自动化 146 项通过，含资产替换与重定向拒绝。Core 声明审批 13 项通过，覆盖仅凭已验证部署无法启用同源执行。夹具进程及数据已清理。
- 隔离 Compose `commerce-check-966f5588` 使用 Admin `a807e2bce3cd` 和订单服务 `185a1583aaf6`。Commerce 经共用工作区路径验证了订单与履约读写、目录和分类变更、应用切换和设置保存、支付连接、错误及重试、权限和同源边界、原单审计及 iframe 回退。旧 `/api/order-workspace` 在运行代码和验收脚本中已移除。隔离容器和数据卷已清理。

## 共享 Dev 联验

- 候选制品：Core `mosaic-base/mosaic:cand-permcode-core`（基于 `main-573e7c31-core` 叠加 `ExtendServiceRegistryPermCode1799000000000` 修复），Admin `mosaic-base/mosaic:main-218cc5f0-admin`（`sha256:a2db0ee2a7b3417eed6de2e2dc228aa1c045008173445efc59760a53841b0264`，启动于 `2026-12-29T10:57:30Z`，A → B → A 全程未重启），订单服务 `mosaic-base/order-service:main-218cc5f0`，临时 Notes `linux/amd64` 镜像 `mosaic-notes-dev-accept:release-a`（`sha256:4624f9c87adb0bd9ca8b42d66f40319ca7a93f2db5da3ffbc519451199e8724f`）与 `:release-b`（`sha256:ee8bcbc587fd276053d5b07c17202924ca91696e3185e878d652d73b627fe8df`）。
- 部署与审批：私有仓临时分支 `temp/notes-esmapp-dev-accept` 登记 `appId: 12`（`serviceKey: deploy-f7c42505ec135350f2931dd8184f4a3781a8efac`，投影入口 `decl-28-2e51b3220ec2dac250778d09`）。依次验证 Release A（部署 `40`，提交 `e962c4cf`）→ Release B（部署 `41`，提交 `bfa056a7`）→ Release A2 回退（部署 `42`，提交 `b261cc48`）；每次新发布在重新审批前均为 `state: pending`、`activeEsmAppEntries: []`。
- 浏览器与数据核验：在已登录后台实测 `https://cms-admin.dev.morphix.app/embed/decl-28-2e51b3220ec2dac250778d09` 原生 ESMApp 渲染与笔记读写（`notes.sqlite` 记录 `id=1`「笔记管理1」，`note_admin_events` 含 `operatorId: "1"` 的 `create`/`update` 审计）及 `/commerce/order` 正常加载。Release B 镜像已移除 `assetA` 仅含 `assetB`，但持久卷 `/data/notes/notes-admin-assets/assets/` 在 B 与 A2 全程均保留 `assetA`、`assetB` 与 CSS 且 SHA-256 与文件名一致，笔记 `id=1` 无丢失。
- 撤权与审计：执行 `service_revoke_esmapp` 后 `activeEsmAppEntries: []`、`hasEsmAppApproval: false`，投影入口保持 `entryType: embed`、`enabled: true` 且 `adminEsmApp` 清空（回退受限 iframe），Commerce 条目保持完好。PostgreSQL `op_sys_service_event` 留存 `#15`（A 批准）、`#16`（B 批准）、`#17`（A2 批准）、`#18`（撤权）与 `#19`（移除登记，`removedEntries: 3`），操作员均为 `roc.liu@hotmail.com`。
- 发现与修复：（1）PostgreSQL `op_sys_service_registry.perm_code` 原为 `varchar(50)`，而 `catalogKey`（47 位）拼接 `:notes:read` 达 58 位导致 `service_approve_application` 500（SQLite 测试未拦截）。已在 `service-registry.entity.ts`、`mcp-tools.registry.ts` 与前向迁移 `1799000000000-ExtendServiceRegistryPermCode.ts` 拓宽至 `255`（单测 4 套 89 项通过，共享 Dev 备份后实测拓宽至 `255`）。（2）Coolify 默认健康检查对 `http://localhost:8186/health` 执行 `curl || wget`，Alpine 镜像缺 `curl` 且 BusyBox `wget` 走 `::1` 不回退 IPv4（部署 `39` 失败）；临时分支曾以 `apk add --no-cache curl` 绕过，现已在 `packages/core/src/system/deploy/drivers/coolify-driver.ts` 根治，创建与更新应用时统一传入 `health_check_host: "127.0.0.1"` 与 `health_check_port`（已补 `coolify-driver.spec.ts` 单测覆盖）。
- 清理：已通过 MCP 停用并移除 `deploy-f7c42505ec135350f2931dd8184f4a3781a8efac` 及全部 `decl-28-*` 子条目（`LEFTOVER_SERVICES: []`），调用 `deploy_stop_application` 停止容器（无运行中 `hxlnybysv4uj93tekro6aryw*`），删除远端临时分支 `temp/notes-esmapp-dev-accept` 与宿主临时构建镜像，并复核共享 Dev 5 个 HTTP 端点全部通过（`200`/`307`）。证据存档 `/private/tmp/mosaic-notes-dev-acceptance-evidence.json`。
