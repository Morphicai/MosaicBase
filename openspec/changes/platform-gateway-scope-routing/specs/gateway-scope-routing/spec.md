## ADDED Requirements

### Requirement: 服务 scope 由平台分配

平台 SHALL 为每个已登记的服务或应用分配全局唯一的 `scope`，Gateway SHALL 使用 `serviceKey -> scope -> target` 绑定路由请求。子应用 SHALL NOT 自己修改 scope 或占用其它服务的 scope。

#### Scenario: 新服务按 scope 接入
- **WHEN** 平台登记 `order-service` 并分配 scope `order`
- **THEN** Gateway SHALL 能够把 `/api/order/*`、`/admin/order/*` 和 `/internal/order/*` 转发到该服务，并去掉入口前缀后保留本地路径

#### Scenario: scope 冲突被拒绝
- **WHEN** 两个服务尝试绑定相同 scope
- **THEN** 平台 SHALL 拒绝第二个绑定，不得让同一个入口随机命中不同服务

### Requirement: Gateway 按 scope 通配转发

Gateway SHALL 按入口、scope 和剩余路径进行通配转发，不要求平台逐条维护子应用的业务路由。目标服务 SHALL 负责判断本地路由是否存在。

#### Scenario: 本地路由映射到外部路由
- **WHEN** order-service 声明本地 `/list`，平台为它分配 scope `order`
- **THEN** `GET /api/order/list` SHALL 被转发为 order-service 的 `GET /list`

#### Scenario: 未知本地路由
- **WHEN** 请求匹配到 `order` scope 但目标服务没有对应本地路由
- **THEN** Gateway SHALL 把请求交给目标服务，由目标服务返回 404；Gateway SHALL NOT 回落到其它业务服务

### Requirement: 统一三个 Gateway Plane

Gateway SHALL 提供 Admin、Public、Internal 三个逻辑入口；同一 scope 可以在不同入口暴露不同访问模式，但目标服务仍然是同一个服务。

#### Scenario: 三个入口使用同一个 scope
- **WHEN** order-service 本地存在 `/create-order`
- **THEN** Gateway SHALL 支持 `/admin/order/create-order` 和 `/internal/order/create-order` 分别转发到该本地路径

#### Scenario: 业务服务端口不可作为公网入口
- **WHEN** 外部请求直接访问业务服务监听端口
- **THEN** 部署网络 SHALL 拒绝该请求；公网访问只能通过 Gateway

### Requirement: 匿名访问按来源区分

系统 SHALL 区分 External Anonymous 与 Internal Anonymous。External Anonymous 可以从 Public Plane 访问；Internal Anonymous 只能从 Internal Plane 访问，且不要求最终用户身份但仍需要内部网络、Gateway 身份或等价的传输保护。

#### Scenario: 外部匿名接口
- **WHEN** 路由声明 External Anonymous
- **THEN** `GET /api/{scope}/*` 可以没有用户 token，但必须经过公网限流、参数校验和响应字段控制

#### Scenario: 内部匿名基础接口
- **WHEN** health、metrics、manifest 或路由发现接口声明 Internal Anonymous
- **THEN** 只有平台内部调用方可以访问，公网请求不得到达该接口

#### Scenario: 内部匿名不能代替服务身份
- **WHEN** 业务服务尝试用 Internal Anonymous 调用积分发放、订单创建或其它业务写接口
- **THEN** 目标服务 SHALL 拒绝该请求，业务写操作必须使用 Service 身份
