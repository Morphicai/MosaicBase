# Proposal

## Why

当前认证 SDK/UI 对用户名密码有固定假设，无法自然表达 Supabase、Auth0、Better Auth 或未来供应商的租户、验证码、OTP、设备确认和二维码登录。平台如果继续规定字段名称和字段类型，就会把每个新供应商都变成平台专用分支。

认证适配器已经负责供应商能力和认证证明，因此需要让适配器同时返回安全、可序列化的 FormSchema，由无界面的 SDK 传递，由默认 Auth UI 或自定义 UI 渲染。这样可以保持供应商扩展、SSR 和未来 React Native 的一致性。

## What Changes

- 新增通用 `FormSchema` 和 `InteractionSchema`，描述 credential-request、challenge 以及 redirect 前置表单。
- 适配器返回字段、校验提示、展示组件 hint、secret 标记、OTP/二维码/设备挑战信息；平台不硬编码 email/password/phone 字段。
- SDK 增加通用的 `begin`、`complete(values)` 和 Challenge 状态订阅能力；现有便捷登录方法只作为封装。
- Auth UI 根据 FormSchema 提供默认渲染器，并支持字段渲染器、Slots、主题和完整自定义 UI。
- 平台 API 传递不透明的 `values`，只做事务、结构安全、脱敏、重放保护、身份归属和平台 Session。
- 适配器最终负责供应商字段校验和供应商调用；未知字段类型不得执行远程代码，只能使用部署时注册的本地 renderer。
- 首个实际闭环以 Supabase email/password 为目标；OTP、二维码和设备确认先完成协议与 UI 扩展点，再分别接入 Runtime。

## Capabilities

### New Capabilities

- `auth-form-schema`: 适配器驱动的表单、凭据事务和 Challenge Schema。

### Modified Capabilities

- `auth-provider-extension`: 适配器公开交互描述从固定密码 Policy 扩展为 FormSchema。
- `auth-provider-runtime`: API 事务接收不透明 values，并支持 challenge 状态。
- `auth-admin-console`: 默认 Auth UI 按 FormSchema 渲染并允许自定义。

## Impact

影响 `@optimus/auth-provider-contract`、`@optimus/auth-sdk`、`@optimus/auth-ui`、Auth Runtime/API、Provider Adapter 和后台/Portal 示例。需要新增协议测试、SSR 测试、Auth UI renderer 测试以及 Supabase password adapter fixture。无数据库迁移；不引入 React、DOM 或供应商 SDK 到 SDK 核心。
