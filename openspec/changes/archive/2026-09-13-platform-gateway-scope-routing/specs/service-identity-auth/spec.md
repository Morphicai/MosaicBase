## MODIFIED Requirements

### Requirement: 服务身份签发

系统 SHALL 为每个服务提供只能由该服务使用的签名密钥。平台可以保留主密钥用于验证或派生，但业务服务部署时 SHALL NOT 获得平台主密钥；Service Client 的签发方法 SHALL 使用当前服务固定的 serviceKey 和专属密钥，不能接收任意 serviceKey 作为冒充其它服务的参数。

#### Scenario: 已登记服务签发自身 token
- **WHEN** order-service 使用自己的身份配置签发 token
- **THEN** token 的 `sub` SHALL 为 order-service，且平台自省返回 order-service 身份

#### Scenario: 服务不能选择其它身份
- **WHEN** order-service 尝试通过 Service Client 为 marketing-service 签发 token
- **THEN** SDK SHALL 拒绝该调用，或平台验证 SHALL 返回 `active: false`

### Requirement: 服务身份不冒充其它服务

系统 SHALL 保证单个服务的身份密钥泄露后，攻击者只能伪造该服务身份，不能伪造其它服务。该保证 SHALL 由密钥隔离和 token 校验提供，而不依赖“服务不会传入错误 serviceKey”的约定。

#### Scenario: 篡改 sub 字段的 token 被拒绝
- **WHEN** 调用方使用 order-service 的密钥把 token 的 `sub` 改为 marketing-service 并重新签名
- **THEN** 平台自省、Gateway 或目标服务 SHALL 返回无效身份

#### Scenario: 单个服务密钥泄露的爆炸半径受限
- **WHEN** order-service 的专属签名密钥泄露
- **THEN** 攻击者 SHALL 不能签发有效的 marketing-service 或 points-service token

## ADDED Requirements

### Requirement: 服务身份绑定目标

Service Token SHALL 包含并校验 issuer、subject、audience、过期时间和必要的唯一标识。Gateway 和目标服务 SHALL 校验 token 是否用于被允许的目标 scope/route。

#### Scenario: audience 不匹配
- **WHEN** 一个只面向 points-service 的 token 被用于调用 order-service
- **THEN** Gateway 或 order-service SHALL 拒绝该请求
