# Proposal: portal-auth-consumption

## Why

Auth API 与管理后台已统一 Provider、Realm、Connection 和平台 session，但 Portal 仍依赖已删除
的 client-user 登录端点和环境变量开关。需要让 Portal 与一个 framework-neutral 登录 SDK 只消费
Realm discovery 和 Auth API，才能把 Auth0、Supabase、用户名密码作为同一组动态登录方式交付。

## What Changes

- SDK 增加 Realm method discovery、credential transaction、native registration 与 Auth session refresh 的
  显式消费 API；不持久化任何 token、密码或 Provider Secret。
- Portal 按 Realm discovery 渲染已启用 Connection：Auth0 走 redirect，Supabase 通过宿主 SDK bridge，
  username-password 按公开 Policy 渲染表单。
- **BREAKING**：移除 Portal、示例和 auth-ui 对已删除 client-user login/register/refresh 端点的依赖。
- Portal 使用统一 Profile View 显示资料，并把未认证跳转、logout、refresh 保持为宿主页面行为。

## Capabilities

### New Capabilities

- `portal-auth-consumption`: Portal 消费 Realm discovery、Provider interaction 和 Profile View 的行为。

### Modified Capabilities

- `client-sdk`: SDK 提供 Provider-neutral 的登录方式发现、认证完成、注册与 session refresh API。
- `unified-auth-chain`: C 端注册和 refresh 通过 Auth API 建立或轮换 httpOnly 平台 session，不再使用旧 client-user 认证端点。

## Impact

- packages/client-sdk、packages/optimus-next、packages/auth-ui 与 Portal 示例/文档。
- 现有 Auth API 不新增浏览器 Secret；Auth0/Supabase Connection 与 Profile View 均由当前控制面提供。
- 需要 Portal browser E2E 覆盖 Auth0、Supabase、内置用户名密码和 session refresh。
