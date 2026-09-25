# Spec Delta

## ADDED Requirements

### Requirement: 管理员配置内置凭据 Connection Policy

系统 SHALL 在 Auth Console 以 Provider-specific 表单展示 `username-password` Connection Policy，
让管理员配置允许的登录标识、注册开关、密码长度和可用验证/恢复能力。界面 SHALL 显示平台不可
调整的安全底线；不得接受自由 JSON、密码哈希参数、速率限制关闭开关或凭据明文。

#### Scenario: 管理员启用 email 与 username 登录
- **WHEN** 管理员在 Auth Console 为 `username-password` Connection 启用 email 和 username 标识并保存合法 Policy
- **THEN** Connection 更新后，绑定 Realm 的公开登录方式描述反映该表单规则，Secret 和哈希参数均不显示

#### Scenario: 管理员尝试不安全配置
- **WHEN** 管理员在控制台输入低于平台下限的密码长度或请求关闭反暴力破解保护
- **THEN** 界面给出明确校验错误且后端不保存该 Policy
