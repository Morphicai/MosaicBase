## MODIFIED Requirements

### Requirement: 域版本失效与响应缓存隔离

路由缓存 SHALL 以 Host 与有效版本隔离。默认情况下，映射域响应 SHALL 强制使用 `Cache-Control: private, no-store` 并剥离各类 CDN 缓存覆盖头（含 `CDN-Cache-Control`、`Surrogate-Control`、`Fastly-Cache-Control` 与 `*-CDN-Cache-Control`）。仅当该 Host 显式启用 `cache` 能力、请求为 `GET` 或 `HEAD`、未向目标转发 Cookie、未绑定站点身份（资产挂载除外）、响应状态为 `200`/`301`/`304`/`308`、上游与平台均未发出 `Set-Cookie` 且上游显式声明无参 `public` 指令且不含 `private`/`no-store` 时，Core 网关与 Portal 入口 SHALL 透传公开缓存头并保证 `Vary` 包含 `Host`（启用语言协商的页面同时包含 `Accept-Language`）。发布、停用、目标撤销或回滚生效后，后续请求 SHALL 不再使用受影响的旧路由与共享响应。

#### Scenario: 交错访问和停用后重访

- **WHEN** 两域在相同路径读取不同页面和资源，且已有缓存，随后停用其中一个 Host 或撤销其中一个入口
- **THEN** 交错访问各自返回正确内容。变更生效后，受影响请求不会读到旧响应，其他可用 Host 和挂载保持原行为。

#### Scenario: 启用 cache 能力的公开页面与资产透传缓存头并隔离语言 Cookie

- **WHEN** 某未绑定站点身份的映射域启用 `cache` 与 `locale` 能力，分别收到不带 Cookie 的公开页面请求、带 `mosaic_locale` Cookie 的页面请求、带 `mosaic_locale` Cookie 的资产挂载请求以及上游返回 `private` 或 `Set-Cookie` 的请求
- **THEN** 不带 Cookie 的公开页面与资产挂载透传上游 `public` 缓存头（含 `CDN-Cache-Control`/`Surrogate-Control`）并附带 `Vary: Host`；带 `mosaic_locale` Cookie 的页面、以及上游返回 `private` 或 `Set-Cookie` 的响应均回退为 `Cache-Control: private, no-store` 且剥离 CDN 缓存头。

### Requirement: 域映射沿用业务安全边界

域名映射 SHALL 不扩大既有 API、Realm、应用、收款或业务权限。新增公开域 SHALL 默认关闭会话续期，且平台入口限已批准的公开能力。匿名映射请求 SHALL 剥离 `Authorization`、`Proxy-Authorization`、客户端伪造的 `x-mosaic-*` 请求头以及未经批准的 Cookie，且资产挂载、公开接口与未启用 `locale` 能力的域 SHALL 不转发 `mosaic_locale` Cookie 与 `Accept-Language`；匿名映射响应（含 HTTP 与 WebSocket 升级响应）SHALL 剥离全部上游 `Set-Cookie`。非匿名映射响应 SHALL 拒绝携带 `Domain=` 属性的 `Set-Cookie` 以防止跨子域 Cookie 污染。映射域的 HTTP `Upgrade`（WebSocket）SHALL 默认拒绝（`403`），仅在非资产页面或默认站点挂载显式启用 `upgrade` 能力且通过严格 `Origin` 校验时放行（映射域的 `/socket.io/` 升级一律拒绝）。使用登录的域 SHALL 按其公开 Origin 验证回调、Cookie 与写请求。跨租户或跨信任边界 SHALL 使用独立 Host。

#### Scenario: 公开域的保留入口与主域登录

- **WHEN** 已有登录主域之外，发布一个仅允许公开页面、资源和所需公开接口的 Host
- **THEN** 新域不会续期登录会话或开放未经批准的协议及业务入口。主域的登录回调、会话更新及有权业务请求继续按现有规则工作。

#### Scenario: 匿名映射域剥离响应 Cookie 且非匿名映射域阻断 Domain Cookie 污染

- **WHEN** 上游在匿名映射页面返回 `Set-Cookie`，或在已授权映射 API 返回同时包含 host-only Cookie 与带 `Domain=` 属性 Cookie 的响应
- **THEN** 匿名映射响应剥离全部上游 `Set-Cookie`；已授权映射 API 仅保留合法 host-only 应用 Cookie 并丢弃带 `Domain=` 属性的 `Set-Cookie`。

#### Scenario: 映射域 WebSocket 升级要求显式启用能力与 Origin 校验

- **WHEN** 客户端向未启用 `upgrade` 能力的映射域发起 WebSocket 升级，或向已启用 `upgrade` 能力的映射域发送不匹配的 `Origin`，或在 `https://` 映射域省略 `Origin`
- **THEN** 网关均返回 `403 Forbidden`；仅当启用 `upgrade` 且 `Origin` 与已发布映射 Origin 精确一致时建立隧道，且匿名升级同样剥离认证头、无关 Cookie 与 101 响应中的 `Set-Cookie`。

### Requirement: 域内裁决先匹配显式页面与资源

对启用映射的 Host，Portal 与 Gateway SHALL 依次处理平台保留入口、该域显式页面与资源、该域默认应用。静态路径段 SHALL 允许安全的 `.` 与 `_`（禁止前导 `.`、尾 `.`、`..`、纯下划线及壳保留根），并支持显式 `exact` 精确挂载（不捕获子路径）。当该域启用 `site` 能力时，显式挂载 SHALL 优先于共享站点品牌资源（`sharedSiteAssets`），且域配置 SHALL 支持 `sharedSiteAssets: false` 以关闭默认站点品牌资源拦截。Zone 注册项 SHALL 支持 `portalVisibility`（`primary` 或 `mapped-only`，默认 `primary`）；`mapped-only` 分区 SHALL 不进入主域路由表、主域分发、主域导航、主域别名与全站首选链接，仅通过已批准的映射域挂载对外服务。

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
- **THEN** 主域分发、`/api/public/zone-routes`、主域导航与全站首选设置均排除该分区；该映射域上的页面请求、域内导航与域内链接正常解析至该分区。

## ADDED Requirements

### Requirement: 映射域受控公开接口与窄范围协议委托

映射域配置 SHALL 支持管理员显式批准的 `publicApis`（含非保留 `scope`、支持静态/`:param`/结尾 `*` 的本地路径与显式 HTTP 方法白名单）及窄范围 `protocolDelegations`（严格限定于平台白名单内协议入口，当前仅允许 `GET`/`HEAD /oauth/consent`，并绑定有效页面分区的契约）。受控 `publicApis` SHALL 不得绕过已绑定的站点身份受保护 API 裁决，且 `publicApis` 与 `protocolDelegations` 均 SHALL 保持匿名请求/响应隔离（剥离认证头、无关 Cookie 与上游 `Set-Cookie`、强制 `Cache-Control: private, no-store`、禁止 WebSocket 升级），并纳入站点身份绑定校验；主域与未获准映射域的壳保留路由保护 SHALL 保持不变。

#### Scenario: 映射域按显式规则放行受控 publicApis 并拒绝越权请求

- **WHEN** 映射域发布 `publicApis` 放行 `GET /items/:itemId`、`GET /docs/*` 与 `POST /leads/submit`（目标为已启用非保留 `publicApi` scope）
- **THEN** 命中的请求按匿名方式代理至目标服务（剥离凭据、Cookie 与上游 `Set-Cookie` 且强制 `private, no-store`）；未授权方法、未命中路径、保留 scope 配置或 WebSocket 升级均被拒绝。

#### Scenario: 仅向显式批准的映射域委托 GET /oauth/consent

- **WHEN** 映射域获批将 `GET /oauth/consent` 委托给已启用页面分区，分别收到合法的 `GET`/`HEAD /oauth/consent`、带重定向响应、以及 `POST /oauth/consent`、`/oauth/authorize` 或 WebSocket 升级请求
- **THEN** `GET`/`HEAD /oauth/consent` 匿名且不缓存地到达目标分区（仅允许外部跳转或回到同一域同分区的合法页面跳转，跳向保留路由返回 `502`）；其余方法、其他 `/oauth/*` 路径、升级请求与未获批映射域一律拒绝，且主域原有 `/oauth/*` 行为不变。
