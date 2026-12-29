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

平台 session SHALL 检查 sid、用户和撤销状态。证明期限 SHALL 约束本次认证接受，不天然等于独立平台会话的期限；明确依赖上游持久租约的路径 SHALL 持久化该租约上限并在刷新时执行。撤销后即使 JWT 未过期 SHALL 失效。

#### Scenario: 已撤销 session
- **WHEN** 用户退出或来源安全撤销后使用原 token
- **THEN** 受保护接口拒绝该请求

#### Scenario: 租约续期
- **WHEN** 依赖有限上游租约的会话请求 refresh
- **THEN** 新会话不超上限，已过期租约拒绝刷新

#### Scenario: 短期 proof
- **WHEN** 有效证明被消费后短期 proof 到期而平台 Session 仍在自身期限内
- **THEN** 未声明持续租约的会话按平台策略验证，不把 proof 到期冒充撤销

### Requirement: Connection 停用立即隔离会话

系统 SHALL 允许管理员明确选择暂停新登录或停用并撤销。安全停用 SHALL 拒绝开始/完成认证并撤销范围内 active session，未完成撤销状态也不能通过会话验证。暂停 SHALL 只阻止新/未完成认证，已建会话按原期限和撤销策略验证；重开 SHALL NOT 擅改 Binding 本地选择。

#### Scenario: 管理员停用 Connection
- **WHEN** 管理员选择停用并撤销一条路径
- **THEN** 不能开始/完成认证，原平台 token 被拒绝

#### Scenario: 仅暂停
- **WHEN** 管理员选择只暂停新登录
- **THEN** 清单移除该路径、新认证失败、既有会话继续按原策略验证

### Requirement: 账号安全版本约束
系统 SHALL 将支持安全状态的账号版本固定于平台会话；签发、读取、刷新 SHALL 核验当前版本。变更后旧会话 SHALL 无法继续访问或刷新；供应商不可用 SHALL 拒绝验证。

#### Scenario: 密码重置
- **WHEN** 已建立平台会话的供应商账号完成密码重置
- **THEN** 原会话及 refresh 无效，重新认证后仍归属原 userId

### Requirement: 目标资源核对会话 Realm 与认证强度

平台 SHALL 在会话验证结果中提供受验证的 Realm、Identity Domain 与认证方式／强度。要求项目或身份域隔离的受保护资源 SHALL 声明可接受的 Realm／Domain 和最低认证强度，并在访问时核对；会话签名正确且在其原 Realm 有效，SHALL NOT 单独构成访问其它 Realm 资源的授权。允许跨 Realm 共享的资源 SHALL 显式声明共享范围。

#### Scenario: 单因素会话访问其它 Realm 专属资源
- **WHEN** 用户持有 Realm A 的手机 OTP 单因素会话，请求只接受 Realm B 的资源
- **THEN** 资源拒绝请求，不因两个 Realm 共用 `ClientUser.userId` 而放行

#### Scenario: 共享资源明确接受两个 Realm
- **WHEN** 资源显式接受 Realm A 和 Realm B，且会话达到该资源的最低认证强度
- **THEN** 有效会话可访问其授权的共享资源

#### Scenario: 敏感操作要求更强认证
- **WHEN** 手机 OTP 单因素会话请求要求额外已绑定凭据的敏感操作
- **THEN** 系统要求追加验证，不能仅凭手机号已绑定或 OTP 已通过而放行

### Requirement: 受控读取已核验的 Generic OIDC 外部主体

系统 SHALL 仅在 `generic-oidc` 登录签发会话时于服务端元数据记录已核验外部主体 `{ issuer, subject }`，并在刷新轮换时与 `centerId` 一同保留，且 SHALL NOT 写入 JWT Claims 或常规验证结果。系统 SHALL 通过 `POST /api/auth/internal-oidc-actor` 仅向持有显式权限 `auth:oidc-actor:read`、使用 `mosaic-internal` Audience 且命中 fail-closed 白名单的服务返回对应外部主体，并重新核验会话、中心会话、启用绑定与 `<= 30s` 有效期上限。

#### Scenario: 白名单服务读取有效 Generic OIDC 会话外部主体

- **WHEN** 已获授 `auth:oidc-actor:read` 且在 `MOSAIC_OIDC_ACTOR_BINDINGS` 中绑定 `(serviceKey, realmKey, connectionKey, issuer)` 的服务携带有效服务身份与 `x-mosaic-audience: mosaic-internal` 请求 `POST /api/auth/internal-oidc-actor`
- **THEN** 系统返回 `{ issuer, subject, realmKey, connectionKey, expiresAt }`，其中 `expiresAt` 不超过当前时间加 `30s`；会话刷新轮换后仍可读取同一外部主体。

#### Scenario: 未授权、配置异常、跨绑定或会话撤销时 fail-closed 拒绝

- **WHEN** 调用方缺少 `auth:oidc-actor:read`、Audience 不匹配、请求体包含未声明字段、服务拥有多条绑定却省略选择器、`MOSAIC_OIDC_ACTOR_BINDINGS` 存在格式错误或重复项、会话并非 `generic-oidc`、Connection/Binding 被停用或归档、或原会话及中心会话已撤销
- **THEN** 接口拒绝请求（`403`）且不返回外部主体信息。
