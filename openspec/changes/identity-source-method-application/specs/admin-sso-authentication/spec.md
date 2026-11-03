# Spec Delta

## MODIFIED Requirements

### Requirement: 管理域认证入口与事务隔离

管理端 SSO SHALL 经发布给 admin-app 的登录方式发起认证事务，事务的 state/nonce/PKCE 保护、回调定位与一次性消费与 C 端事务一致，由统一认证链承载。事务的应用归属 SHALL 决定完成策略：admin-app 事务 SHALL NOT 接受 C 端入口的会话建立请求，C 端入口 SHALL NOT 用于建立管理会话；应用不匹配的请求 SHALL 明确拒绝。既有的独立管理端 SSO begin/exchange 端点在统一链承载后 SHALL 收敛，不保留兼容别名。

#### Scenario: 管理域发起登录
- **WHEN** 管理后台为已发布 admin-app 的方式发起 SSO 登录
- **THEN** 创建带过期时间的一次性事务并跳转到身份源授权页，事务不泄露私有凭据

#### Scenario: 跨域拒绝
- **WHEN** 以 C 端入口的回调或事务尝试建立管理会话
- **THEN** 请求被拒绝且不签发任何管理身份

### Requirement: feishu-web 身份源驱动

管理端 SHALL 支持任意经注册的供应商来源提供的企业身份源，包括标准 OIDC（如自托管 Keycloak、Entra ID）与内置非 OIDC 驱动（如飞书网页登录）；驱动 SHALL 提供授权码 + 用户信息获取、配置字段与密钥只写不读、启停语义遵循既有驱动契约。驱动 SHALL 校验授权响应的防重放参数，身份源错误 SHALL NOT 被当作"身份不存在"返回给登录者，也不在响应中回显上游敏感细节。管理域供应商选择 SHALL 与 C 端同一目录，不因 UI 白名单排除标准 OIDC 类来源。

#### Scenario: 正常飞书登录
- **WHEN** 管理员在飞书授权页同意并回调平台
- **THEN** 平台获取并验证飞书身份，进入链接判定与会话建立流程

#### Scenario: 标准 OIDC 来源登录
- **WHEN** 管理员经已注册的标准 OIDC 来源（如 Keycloak）完成授权回跳
- **THEN** 平台验证 ID Token 并进入链接判定与会话建立流程

#### Scenario: 上游故障
- **WHEN** 身份源接口不可用或返回错误
- **THEN** 登录者看到可重试的通用失败反馈，管理端审计记录真实原因
