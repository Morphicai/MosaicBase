# Provider Extension Protocol 验收记录

日期：2026-10-01。范围：Provider Contract、Probe、Management Adapter、Supabase OAuth 实现和 Auth0 M2M。

## 已通过

- `@optimus/auth-provider-contract`：13 项测试通过，覆盖 Extension Manifest、allowlist、重复注册、Runtime 敏感输出、Probe 状态和 Supabase/Auth0/Better Auth/mock 扩展 fixture。
- API：Provider Extension、Probe、Management Adapter、Auth Source Configuration 相关测试通过；API Nest 构建通过。
- 管理发现：Auth0 和 Supabase 发现优先使用 Management Registry，保留历史快照和部分目录语义；托管 Plan 按 Manifest Runtime Method 创建 Connection，不再只允许 Supabase。
- Supabase Probe：使用真实 Project URL + Publishable Key 请求 `/auth/v1/settings`，HTTP 200，返回完整 `external` 状态。当前测试项目的 Google、Apple、Azure、GitHub、Phone 均为关闭，Email 为开启。未读取用户列表或 Secret Key。
- Auth0 M2M：使用注入的 Tenant Domain、M2M Client Credentials 获取 Management API Token，读取 Connections 和 Clients 均 HTTP 200；本次 Tenant 返回 0 条 Connection、5 个 Client。没有输出 Token、Secret 或原始用户资料。
- 管理后台：已增加“连接 Supabase”入口；OAuth 回调后显示可访问 Project 选择框，选择后生成只读 Discovery Plan。手动凭据仍保留为高级备用入口。

## 尚未通过/需要环境配置

- Supabase OAuth 浏览器授权：当前 `mx-env` 中没有 `SUPABASE_OAUTH_CLIENT_ID` 与 `SUPABASE_OAUTH_CLIENT_SECRET`，无法真实执行 Supabase OAuth App 回调、refresh 和 revoke 验收。代码已实现 PKCE、一次性 state、服务端 Token Exchange、项目选择和 refresh 轮换。
- Auth0 M2M 当前只完成真实读取验收；Auth0 不采用通用用户点击授权读取 Tenant 配置，运行管理面使用 M2M Client Credentials。
- 当前 dev API 进程可能因构建被停止；OAuth 回调验收前需要通过 `pnpm dev:auth` 重新启动服务，并在 API 环境中配置 Supabase OAuth App 的回调：
  `http://localhost:8084/api/auth/onboarding/oauth/supabase/callback`。

## 安全结论

- Management OAuth Token 只存在服务端 Cache/加密 Credential Store，不进入前端或 ProviderMethod。
- Publishable Key 只作为运行凭据；平台不会读取或保存 `sb_secret`、`service_role` 或数据库密码。
- Probe 的 `ready` 只表示 Runtime Settings 可访问，不能替代真实登录试验或 Connection 发布准入。
- Discovery 不自动发布 Realm Binding；仍要求导入、配置检查、真实试登录和管理员发布。

## 复测命令

```sh
pnpm dev:auth
```

Supabase OAuth App 配置注入后，使用后台“连接 Supabase”按钮开始真实授权。此项完成后才可勾选 OpenSpec 任务 4.3 并归档变更。
