## Purpose
定义业务服务通过 Internal Plane 和 Service Client 调用其它服务的身份、授权和可靠性边界。

## Requirements

### Requirement: 服务间调用经过 Internal Plane

业务服务之间 SHALL 通过经过入口认证的 Internal Plane 调用，不得直接使用其它服务的公网
地址、容器端口或数据库。服务调用 SHALL 使用统一 Service Client 或等价的基座 SDK；Gateway
在生产环境 SHALL 先验证 Service Token audience 或内部共享密钥，再将请求转发给目标服务。

#### Scenario: 服务发现后调用目标服务
- **WHEN** marketing-service 调用 points-service
- **THEN** Service Client SHALL 根据服务目录解析目标 scope，携带目标 audience 的 Service Token，
  通过 Internal Plane 转发请求

#### Scenario: 未认证 Internal 请求
- **WHEN** 一个公网请求不带 Service Token 或内部共享密钥访问 `/internal/partner/service-check`
- **THEN** Gateway SHALL 拒绝请求，目标服务 SHALL 不收到该请求

#### Scenario: 直接访问目标端口被拒绝
- **WHEN** 一个业务服务直接访问另一个业务服务的监听端口
- **THEN** 网络或服务侧 SHALL 拒绝该调用，不能把绕过 Gateway 作为正常集成方式

### Requirement: 服务身份绑定调用方

Internal Plane SHALL 能识别调用服务，并校验目标服务是否允许该调用。Gateway 和目标服务均
不得仅因 URL 中出现 `/internal` 就信任调用方。Service Token SHALL 只能代表签发服务自身，
不能因为调用方传入任意 serviceKey 或持有共享主密钥而冒充其它服务。`@ServiceAuth` 只完成
身份认证，业务写入或敏感读取还 SHALL 需要 `@RequireGrant` 或等价的目标调用方策略。

#### Scenario: 合法服务调用
- **WHEN** marketing-service 使用自身 service identity 调用被允许的 points-service 路由
- **THEN** Gateway 和目标服务 SHALL 识别调用方为 marketing-service 并继续执行目标服务授权

#### Scenario: 冒充其它服务
- **WHEN** marketing-service 尝试构造 sub=order-service 的 service token，或使用 partner audience
  访问 order Internal Plane
- **THEN** 自省、Gateway 或目标服务 SHALL 拒绝该身份

#### Scenario: 合法身份但没有目标能力
- **WHEN** 一个已登记的服务持有合法 service token，但没有目标 Internal 路由所需 grant
- **THEN** 目标服务 SHALL 返回 403，不得因为 token 有效就允许业务写入

### Requirement: 用户身份和服务身份不混用

服务间调用 SHALL NOT 通过转发 admin token 或 client token 获得服务级能力。若服务代表用户执行操作，调用 SHALL 分别携带服务身份和受签名、受 audience 限制的 actor context。

#### Scenario: 用户 token 不能替代 service token
- **WHEN** 调用方只有高权限 admin/client token 而没有合法 service identity
- **THEN** Internal Plane 的 Service 路由 SHALL 拒绝该请求

### Requirement: 服务调用具备可靠性契约

Service Client SHALL 支持超时、错误归一和 requestId/trace 传递；非幂等写请求 SHALL 使用业务幂等键，只有幂等请求或明确声明可重试的请求可以自动重试。

#### Scenario: 重试不重复业务写入
- **WHEN** 服务调用因网络超时重试同一个幂等写请求
- **THEN** 目标服务 SHALL 根据幂等键返回同一业务结果，不得重复创建或重复发放

### Requirement: HTTP网关隔离平台会话Cookie
HTTP网关 SHALL 不向子服务转发基座管理员、嵌入身份、客户端刷新或待关联凭据Cookie。admin/internal Plane SHALL 不转发浏览器Cookie；page/publicApi SHALL 仅保留其可用的访问与应用Cookie。上游响应 SHALL 不覆盖平台管理员、客户端访问/刷新、待关联或嵌入凭据Cookie；admin/internal响应 SHALL 不写入浏览器Cookie。

#### Scenario: 上游凭据边界
- **WHEN** 请求包含平台私有Cookie并经网关进入服务
- **THEN** HTTP上游收不到该私有凭据，显式授权头和适用的应用访问Cookie仍按原协议处理

#### Scenario: 上游覆盖会话
- **WHEN** 子服务响应尝试设置平台会话Cookie
- **THEN** 该Cookie被剥离，page/publicApi的非平台应用Cookie可保留
