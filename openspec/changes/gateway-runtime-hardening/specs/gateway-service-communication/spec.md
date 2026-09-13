## MODIFIED Requirements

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
