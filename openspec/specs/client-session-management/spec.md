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
