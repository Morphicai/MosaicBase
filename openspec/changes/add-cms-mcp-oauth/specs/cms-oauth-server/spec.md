# Spec Delta

## ADDED Requirements

### Requirement: OAuth 2.1 Authorization Server（node-oidc-provider）
CMS SHALL 使用 `node-oidc-provider`（OpenID Certified OAuth 2.0 AS）提供 OAuth Server 能力，含授权码 + PKCE S256（RFC 6749/7636）、动态客户端注册（RFC 7591）、Token 撤销（RFC 7009）、Token Introspection（RFC 7662）、AS Metadata（RFC 8414）、Protected Resource Metadata（RFC 9728）。SHALL 实现四个适配点：存储 Adapter（7 方法）、登录页 + consent 页、jwks 密钥、client/user 校验。

#### Scenario: 存储 Adapter 映射到 TypeORM
- **WHEN** 实现 `upsert / find / findByUid / findByUserCode / destroy / consume / revokeByGrantId`
- **THEN** 映射到 TypeORM 存储，支持过期和撤销（参考 memory_adapter.js 范本）

#### Scenario: agent 发起 OAuth 授权
- **WHEN** agent 调用 `/oauth/authorize`（含 PKCE challenge）
- **THEN** 重定向到登录页（`/interaction/:uid`），用户登录授权后 agent 获取 authorization code

#### Scenario: agent 获取 access_token
- **WHEN** agent 用 authorization code + code_verifier 调用 `/oauth/token`
- **THEN** 返回 access_token + refresh_token（node-oidc-provider 内建 PKCE 校验和授权码一次性）

#### Scenario: 授权码重用被检测
- **WHEN** authorization code 被重用
- **THEN** 撤销已发 token（node-oidc-provider 内建重放检测）

### Requirement: Token 类型隔离
OAuth access_token SHALL 用独立 `audience` + `type`（与管理员会话 JWT 不同），`UnifiedAuthGuard` / `verifyToken` / introspection 三处 SHALL 双向拒收。

#### Scenario: OAuth token 不能调管理 API
- **WHEN** OAuth access_token 直接调用 `/api/manage/*`（非 MCP）
- **THEN** 拒绝（audience 不匹配）

#### Scenario: 管理员 JWT 不能当 OAuth token
- **WHEN** 管理员会话 JWT 调用 `/mcp`
- **THEN** 拒绝（type 不匹配）

### Requirement: Token 生命周期
SHALL 配置：access_token 1h、refresh_token 30d（轮换 + credentialVersion 耦合）、authorization_code 60s（一次性 + 重放检测）。改密码/改凭据 SHALL 使所有 OAuth token 失效（grant 级撤销）。

#### Scenario: refresh token 轮换
- **WHEN** agent 用 refresh_token 续期
- **THEN** 旧 refresh_token 失效，返回新 access_token + 新 refresh_token

#### Scenario: 改密码后 token 失效
- **WHEN** 管理员改密码（credentialVersion 变化）
- **THEN** 所有 OAuth token 失效（grant 级撤销）

#### Scenario: 来源禁用后 token 失效
- **WHEN** 连接被禁用（来源纪元变化）
- **THEN** 关联的 OAuth token 失效

### Requirement: 登录页 + consent 页（bridge 到 admin-session）
登录页 SHALL 复用现有管理员会话认证（admin-session），consent 页 SHALL 展示请求的 scopes 供用户确认。登录成功后调用 `provider.interactionFinished()` 回填授权结果。SHALL NOT 新增独立凭据入口（复用 `POST /api/login/challenge` 体系，不绕过 admin-login-protection）。

#### Scenario: 用户登录并授权
- **WHEN** 用户访问 `/interaction/:uid`，输入管理员凭据
- **THEN** 复用 admin-session 登录，consent 页展示 scopes，确认后调用 `interactionFinished()` 完成授权

#### Scenario: 拒绝授权
- **WHEN** 用户在 consent 页拒绝
- **THEN** 返回 `access_denied`，不签发授权码
