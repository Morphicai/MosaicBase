## MODIFIED Requirements

### Requirement: 服务身份只能代表签发服务自身

系统 SHALL 为每个服务提供独立的服务身份密钥或非对称密钥对。Service Client SHALL 默认只能为当前配置的服务签发 token，调用方不得通过传入任意 `serviceKey` 选择其它服务身份。

#### Scenario: 当前服务签发自身 token
- **WHEN** order-service 使用自己的服务身份配置签发 token
- **THEN** token 的 subject SHALL 为 order-service，且平台自省返回 order-service 身份

#### Scenario: 当前服务尝试签发其它服务 token
- **WHEN** order-service 请求 SDK 为 marketing-service 签发 token
- **THEN** SDK SHALL 拒绝该请求，或平台验证 SHALL 返回 inactive

#### Scenario: 单服务密钥泄露
- **WHEN** 单个服务的签名密钥泄露
- **THEN** 攻击者 SHALL 不能签发其它服务的有效身份 token

### Requirement: 内部调用身份具备目标约束

Service Token SHALL 包含并校验 issuer、subject、audience、过期时间和必要的唯一标识；目标服务 SHALL 继续根据 service identity 和 grants 判断是否允许具体调用。

#### Scenario: audience 不匹配
- **WHEN** 一个只面向 points-service 的 token 被用于调用 order-service
- **THEN** Gateway 或 order-service SHALL 拒绝该 token
