## MODIFIED Requirements

### Requirement: 域内裁决先匹配显式页面与资源

对启用映射的 Host，Portal 与 Gateway SHALL 依次处理平台保留入口、该域显式页面与资源、该域默认应用。静态路径段 SHALL 允许安全的 `.` 与 `_`（禁止前导 `.`、尾 `.`、`..`、纯下划线及壳保留根），并支持显式 `exact` 精确挂载（不捕获子路径）。当该域启用 `site` 能力时，显式挂载 SHALL 优先于共享站点品牌资源（`sharedSiteAssets`），且域配置 SHALL 支持 `sharedSiteAssets: false` 以关闭默认站点品牌资源拦截。Zone 注册项 SHALL 支持 `portalVisibility`（`primary` 或 `mapped-only`，默认 `primary`）；`mapped-only` 分区 SHALL 不进入主域路由表、主域分发、主域自动导航和主域别名，仅通过已批准的映射域挂载对外服务。

#### Scenario: 显式资产不被根应用覆盖

- **WHEN** 默认应用可处理根路径，Docs 已批准独占 `/docs-static` 资源
- **THEN** HTTP 请求 `/docs-static/_next/static/app.js` 经 Portal 和 Gateway 一致到达 Docs 资产入口。默认应用仍处理自己的获准框架资源。

#### Scenario: 同一域无法发布冲突规则

- **WHEN** 同一 Host 上两个入口竞争同一显式页面前缀或同一资产范围，且没有唯一获准的归属
- **THEN** 发布被拒绝并标明冲突。既有版本仍生效，另一 Host 上的同名路径继续可用。

#### Scenario: 显式资源、精确挂载与 sharedSiteAssets 覆盖

- **WHEN** 映射域启用 `site` 能力，分别配置 `/_next/static` 前缀资源挂载、`/favicon.ico` 精确挂载或设置 `sharedSiteAssets: false`
- **THEN** 显式挂载路径路由至获准目标且精确挂载不吞并子路径；未显式覆盖的共享品牌资源默认走默认站点，设置 `sharedSiteAssets: false` 后统一交由该域默认应用处理。

#### Scenario: mapped-only 分区仅通过已批准映射域可见

- **WHEN** 一个已启用 zone 登记为 `portalVisibility: "mapped-only"` 并被挂载至某映射域
- **THEN** 主域分发、`/api/public/zone-routes`、主域自动导航均排除该分区；该映射域上的页面请求、域内导航与域内链接正常解析至该分区。

#### Scenario: 仅映射域入口获得全站链接

- **WHEN** 管理员明确批准 mapped-only 分区唯一完整的 preferred 挂载
- **THEN** 允许全站通过逻辑路径解析到该挂载，主域仍不分发此分区，菜单需显式绑定。没有首选、首选失效或深链被覆盖时该分区无全站链接。

## ADDED Requirements

### Requirement: 页面入口按逻辑路径寻址

每个页面入口 SHALL 占用稳定的 pathPattern，同一服务可登记不同入口。全站寻址 SHALL 按具体度确定逻辑归属，再检查公开地址能否回到同一入口与原路径。主域回退仅限仍归属同一入口的公开路径。平台 SHALL 保留平台保留路径、查询参数、静态资源和协议回调边界。

#### Scenario: 主域和独立域的深链冲突

- **WHEN** /docs/* 可在主域公开，而仅映射域入口 /docs/manual/* 的目标域 /manual/42 被别的应用覆盖
- **THEN** 解析 /docs/manual/42 不返回其他应用或主域地址。绑定 docs 的菜单不能被新入口接管。

#### Scenario: 移动公开入口

- **WHEN** /shop/* 从 shop.example.com 的根挂载移动至 store.example.com/mall
- **THEN** 新解析的 /shop/orders 指向 store.example.com/mall/orders，原逻辑契约保持不变。
