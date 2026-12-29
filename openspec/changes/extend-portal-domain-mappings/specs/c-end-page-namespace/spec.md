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
