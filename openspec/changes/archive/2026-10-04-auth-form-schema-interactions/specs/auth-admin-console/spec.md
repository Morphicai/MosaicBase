# Spec Delta

## ADDED Requirements

### Requirement: Auth UI 根据 FormSchema 渲染并支持覆盖

默认 Auth UI SHALL 根据适配器 FormSchema 渲染字段、错误、加载和 Challenge 状态。Auth UI SHALL 支持字段 renderer、布局 slot、主题和完整自定义 UI；自定义 renderer SHALL 在部署代码中注册，不得从 schema 加载远程组件。

#### Scenario: 默认邮箱密码表单
- **WHEN** SDK 返回 Supabase email/password FormSchema
- **THEN** Auth UI 显示邮箱和密码字段并按 schema 提交 values

#### Scenario: 自定义 OTP renderer
- **WHEN** 应用注册 OTPField renderer
- **THEN** Auth UI 使用应用 renderer 展示 OTP，同时保持 SDK 的 transaction 和 Session 流程不变

#### Scenario: 完整自定义 UI
- **WHEN** 应用不使用默认 Auth UI
- **THEN** 应用可以直接使用 SDK 的 schema、begin、complete 和 challenge subscription 完成认证

