# client-session-management Specification

## Purpose
为 C 端提供 realm-scoped、可撤销的平台会话，使外部身份令牌不会直接进入 Gateway 或业务服务。

## Requirements

### Requirement: 平台会话签发

系统 SHALL 为已认证 ClientUser 签发带 internal user ID、realm、audience、`sid` 和认证时间的平台 session；外部 Provider token SHALL NOT 被作为平台业务凭据签发给下游。

#### Scenario: 外部身份登录
- **WHEN** 外部身份被身份目录解析为 ClientUser
- **THEN** 浏览器仅获得平台 session Cookie，Gateway/L2 不接收外部 token

### Requirement: 会话撤销与有效期边界

系统 SHALL 在验证平台 session 时检查 `sid` 与用户状态。由外部 Provider 建立的会话 SHALL 不晚于外部凭据与 Realm 策略允许的有效期，且撤销后即使 JWT 未过期也必须失效。

#### Scenario: 已撤销 session
- **WHEN** 用户登出或 Connection 被停用后再次使用其原 platform token
- **THEN** 受保护接口拒绝该请求

### Requirement: Connection 停用立即隔离会话

系统 SHALL 提供仅系统管理员可调用的 Connection 启停操作。停用 SHALL 同时禁用其
Realm binding、撤销该 Connection 的所有 active session，并使任何未完成的撤销状态也无法
继续通过 session 验证。

#### Scenario: 管理员停用 Connection
- **WHEN** 系统管理员停用一个已被 C 端用户使用的 Connection
- **THEN** 该 Connection 不再能启动认证，且它先前签发的 platform token 被拒绝
