# gateway-topology Specification

## Purpose
定义 Optimus 的统一入口拓扑：L0 只连接 `optimus-api` Gateway，Gateway 使用服务目录中的
`serviceKey -> scope -> target` 路由，L2 服务端口不作为公网入口。

## Requirements

### Requirement: Gateway 路由权威来自服务目录

生产环境 SHALL 使用服务目录的 scope 和 Plane target 决定页面、Public API、Admin、Internal
请求的转发目标。子应用新增本地 Controller 路由不需要平台逐条配置。

#### Scenario: 新增本地路由自动可达
- **WHEN** 已启用服务登记 scope `order`，并新增本地 `/list`
- **THEN** `GET /api/order/list` SHALL 转发为服务的 `GET /list`

#### Scenario: 停用 scope 停止全部入口
- **WHEN** 服务目录把 scope 所属服务设为 disabled
- **THEN** 该 scope 的 Public、Admin、Internal 和页面入口 SHALL fail-closed，不得回落其它服务

### Requirement: 四类入口统一由 Gateway 承载

Gateway SHALL 提供 `/{scope}/*` 页面、`/api/{scope}/*` Public API、`/admin/{scope}/*` Admin
和 `/internal/{scope}/*` Internal 四类入口；每个 `plane + scope` SHALL 最多绑定一个 target。

#### Scenario: 页面与 API 使用不同 target
- **WHEN** scope `marketing` 的页面 target 为 `marketing-zone`、API target 为 `marketing-service`
- **THEN** 页面和 API SHALL 分别到达各自 target，且不需要逐路由配置

### Requirement: 管理嵌入页面经过 Admin Plane

iframe、Wujie 和 native 容器的页面与 API SHALL 使用 `/admin/{scope}/*` 和同源 Admin Plane，
浏览器 SHALL NOT 直接使用服务目录里的内部 `baseUrl`。

#### Scenario: 无管理权限
- **WHEN** 管理用户没有目标服务所需权限码
- **THEN** 目标服务 SHALL 返回 403；菜单隐藏不能替代后端校验

### Requirement: L2 端口不可绕过 Gateway

生产部署 SHALL 不把 L2 服务端口映射到公网；业务服务即使收到直连请求，也 SHALL 在生产 boundary
拒绝没有有效 Gateway context 的请求。

#### Scenario: 直连业务端口
- **WHEN** 外部请求直接访问 order-service 监听端口
- **THEN** 网络或服务边界 SHALL 拒绝该请求
