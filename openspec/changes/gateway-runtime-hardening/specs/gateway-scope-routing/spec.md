## MODIFIED Requirements

### Requirement: Gateway 按 scope 通配转发

Gateway SHALL 按入口、scope 和剩余路径进行通配转发，不要求平台逐条维护子应用的业务
路由。平台自身 API 的一级路径 SHALL 在 scope 解析前被识别并旁路到 `optimus-api`；已登记
业务 scope 的目标服务 SHALL 负责判断本地路由是否存在。

#### Scenario: 本地路由映射到外部路由
- **WHEN** order-service 声明本地 `/list`，平台为它分配 scope `order`
- **THEN** `GET /api/order/list` SHALL 被转发为 order-service 的 `GET /list`

#### Scenario: 平台路由不被当作业务 scope
- **WHEN** 客户端请求平台自身的 `POST /api/login/challenge`
- **THEN** Gateway SHALL 旁路该请求，交给 `optimus-api` 的平台 Controller

#### Scenario: 未知本地路由
- **WHEN** 请求匹配到 `order` scope 但目标服务没有对应本地路由
- **THEN** Gateway SHALL 把请求交给目标服务，由目标服务返回 404；Gateway SHALL NOT 回落到其它业务服务

### Requirement: 匿名访问按来源区分

系统 SHALL 区分 External Anonymous 与 Internal Anonymous。External Anonymous 可以从 Public
Plane 访问；Internal Anonymous 只能从 Internal Plane 访问，且不要求最终用户身份但仍需要
生产环境中的合法 Service Token、内部共享密钥或等价的传输保护。Gateway SHALL 在生产环境
先校验 Internal 请求来源，再向上游注入不可由客户端伪造的 `plane` 和 `audience` context；
目标服务 SHALL 校验该 context。

#### Scenario: 外部匿名接口
- **WHEN** 路由声明 External Anonymous
- **THEN** `GET /api/{scope}/*` 可以没有用户 token，但必须经过公网限流、参数校验和响应字段控制

#### Scenario: 内部匿名基础接口
- **WHEN** health、metrics、manifest 或路由发现接口声明 Internal Anonymous
- **THEN** 生产环境只有通过 Gateway Internal 入口认证的平台调用方可以访问，公网请求不得到达该接口

#### Scenario: 开发环境 loopback 调试
- **WHEN** development 环境的本机探测访问 Internal Anonymous 基础接口
- **THEN** Gateway 可以允许 loopback 调试，但该放行 SHALL NOT 在 production 环境生效

#### Scenario: 内部匿名不能代替服务身份
- **WHEN** 业务服务尝试用 Internal Anonymous 调用积分发放、订单创建或其它业务写接口
- **THEN** 目标服务 SHALL 拒绝该请求，业务写操作必须使用 Service 身份和所需 grant

#### Scenario: Public Plane 不能调用内部匿名接口
- **WHEN** 外部请求使用 `/api/{scope}/*` 访问一个只声明 Internal Anonymous 的本地路径
- **THEN** Gateway 或目标服务 SHALL 拒绝该请求，即使本地路径本身存在

### Requirement: Gateway Context 绑定入口

Gateway SHALL 为通过入口认证的转发请求注入经过 Gateway 保护的 context，至少包含 `plane`、
`scope`、`audience` 和 `requestId`。目标服务 SHALL 只信任 Gateway 生成或签名的 context，
不得信任客户端同名 Header。

#### Scenario: 客户端伪造 plane
- **WHEN** 客户端自行提交 `plane=internal` 或 `audience=other-service`
- **THEN** Gateway 或目标服务 SHALL 拒绝伪造值，不能把外部请求当成内部请求

#### Scenario: Internal Service Token audience 不匹配
- **WHEN** 合法但 audience 为 `marketing-service` 的 Service Token 请求 `/internal/order/health`
- **THEN** Gateway SHALL 拒绝该请求，不得为 order-service 签发 context

#### Scenario: 同一 localPath 的不同入口
- **WHEN** Admin 和 Service 都需要访问相同的本地 `/create-order`
- **THEN** 子应用 SHALL 为各入口声明独立的认证语义，目标服务 SHALL 根据可信 context 和对应 Guard 区分请求
