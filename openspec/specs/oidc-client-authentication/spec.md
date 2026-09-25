# oidc-client-authentication Specification

## Purpose
通过通用 OIDC Driver 为 Auth0 和兼容身份源提供安全的浏览器授权码登录，不为每个厂商复制认证链路。

## Requirements

### Requirement: OIDC 授权码登录

系统 SHALL 使用固定 Connection 的 Discovery 配置、精确注册 redirect URI、transaction-specific state、nonce 和 PKCE 完成 OIDC Authorization Code 登录，并验证 token 的签名、issuer、audience、nonce 和有效期。若管理员为 Auth0 Connection 固定配置了上游 Connection 名称，系统 SHALL 只在 `/authorize` 请求中使用该值；客户端不得提交或覆盖它。

#### Scenario: 有效 Auth0 回调
- **WHEN** Auth0 Connection 返回与已发起 transaction 匹配的授权码
- **THEN** 系统在完成所有 OIDC 校验后产出 VerifiedExternalIdentity

#### Scenario: 回调混淆或重放
- **WHEN** callback 的 state、nonce、issuer、redirect URI 或 PKCE verifier 不匹配
- **THEN** 系统拒绝认证且不创建平台会话

#### Scenario: Auth0 使用非默认数据库 Connection
- **WHEN** 管理员为 Auth0 Connection 配置固定的数据库 Connection 名称
- **THEN** `/authorize` 请求携带该名称，且客户端请求无法将其替换为其它上游 Connection
