# Spec Delta

## ADDED Requirements

### Requirement: 适配器返回通用 FormSchema

Provider Extension SHALL 为输入型认证提供安全 FormSchema，并为 Challenge 方式提供 Challenge Schema。适配器可以声明供应商专用字段，但 SHALL 使用不透明字段 ID、通用 JSON 类型和本地 renderer key；不得要求平台核心增加供应商名称分支。

#### Scenario: 新供应商增加自定义字段
- **WHEN** 新适配器返回 tenant、captcha 或 deviceApproval 字段
- **THEN** 平台可以安全公开 schema，默认 UI 通过通用 renderer 或本地扩展渲染

### Requirement: 适配器负责字段和身份证明

适配器 SHALL 负责将 values 映射到供应商 API、执行最终字段校验、处理供应商错误并返回统一 VerifiedExternalIdentity。适配器 SHALL NOT 返回供应商 access token、refresh token、密码或平台 Session。

#### Scenario: 供应商密码认证
- **WHEN** Supabase 适配器收到 email/password values
- **THEN** 适配器调用 Supabase Auth 并仅返回经过 issuer、subject、audience、过期时间验证的身份

