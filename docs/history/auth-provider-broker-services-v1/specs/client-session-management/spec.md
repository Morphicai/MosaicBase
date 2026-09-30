# Spec Delta

## MODIFIED Requirements

### Requirement: 会话撤销与有效期边界
平台 session SHALL 核对 sid、用户状态、认证范围和当前撤销；依赖上游租约的会话 SHALL 保存并在刷新时继续执行该租约上限。一次性 ticket 期限 SHALL 不等同持久业务会话期限。

#### Scenario: 已撤销 session
- **WHEN** 用户退出或供应商被安全撤销后使用原 token
- **THEN** 请求被拒绝，即使 JWT 尚未过期

#### Scenario: 上游租约续期
- **WHEN** 依赖有限上游租约的 session 请求刷新
- **THEN** 新会话不超过该租约截止时间，租约已过期时刷新被拒绝

### Requirement: Connection 停用立即隔离会话
管理员 SHALL 可暂停新登录或停用并撤销会话。安全停用 SHALL 撤销受影响会话并拒绝开始／完成认证；暂停 SHALL 从清单移除并拒绝新认证，但保持既有会话按既定有效期与撤销状态验证。操作 SHALL 不擅自改写其它范围的发布选择。

#### Scenario: 管理员停用 Connection
- **WHEN** 管理员选择停用并撤销
- **THEN** 新认证和该 Connection 的原平台会话均被拒绝

#### Scenario: 仅暂停新登录
- **WHEN** 管理员暂停一条路径而未安全撤销
- **THEN** 新登录被阻止，已建立的平台 session 按原策略继续验证
