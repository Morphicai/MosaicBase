# Spec Delta

## ADDED Requirements

### Requirement: 账号安全版本约束
系统 SHALL 将支持安全状态的账号版本固定于平台会话；签发、读取、刷新 SHALL 核验当前版本。变更后旧会话 SHALL 无法继续访问或刷新；供应商不可用 SHALL 拒绝验证。

#### Scenario: 密码重置
- **WHEN** 已建立平台会话的供应商账号完成密码重置
- **THEN** 原会话及 refresh 无效，重新认证后仍归属原 userId
