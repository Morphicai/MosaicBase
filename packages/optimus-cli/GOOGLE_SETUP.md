# 用 CLI 完成 Google 配置到可用的闭环

> 2026-09-29：CLI 配置模板与浏览器会话接回能力已实现并验证；本机尚无 Google Client ID/Secret 来源，真实 Google 登录仍待实际配置。

## 已查到的信息与需要手动补的字段

| 项目 | 实际状态／操作 |
|---|---|
| 本机平台 | Gateway `http://localhost:8084`，Realm `default-client`，当前只公开 `username-password` |
| 本机超级管理员 | 只读盘点确认有效账号为 `auth-demo-admin`；没有可用密码来源。将该账号及其真实密码配置到下列环境键；不重置账号 |
| Google Web OAuth Client | 本机尚无 Client ID/Secret 来源。可从可访问的 Google Cloud 项目中选择现有 Web Client，或新建 Web Client |
| Google Authorized redirect URI | 必须配置为 `http://localhost:8084/api/auth/callback`，与本次 CLI 模板完全相同 |
| Google 测试账号 | 用户在浏览器完成登录与授权；若 Google 项目限制测试用户，需把该账号加入允许清单 |
| Auth0 管理 API | 现有凭据可读取配置；`google-oauth2` Connection 没有启用任何 Application，API 未返回上游 Google Client ID/Secret，不能由回包是否含 Secret 单独推断已配置或未配置 |
| Supabase | 公共 Auth settings 确认 Google 与 Azure/Microsoft 均未启用；此轮先完成直连 Google |
| MCP | 当前未提供 Auth0/Supabase/Google Cloud 工具；Chrome MCP 没有连接，不能宣称已读取浏览器登录身份 |

缺少的本地输入集中到 `.env.auth-e2e.local`，使用 morphix-env 编辑器填写：

```text
AUTH_E2E_ADMIN_ACCOUNT = auth-demo-admin
AUTH_E2E_ADMIN_PASSWORD = 当前 dev 超管的真实密码
OPTIMUS_GOOGLE_CLIENT_ID = Google Web OAuth Client ID
OPTIMUS_GOOGLE_CLIENT_SECRET = 该 Client 的 Secret
```

上面是字段说明，Secret 不放进命令参数、代码、模板或对话。编辑器命令：

```bash
mx-env edit --no-global -f .env.auth-e2e.local --source __mx_legacy_local
```

Google Client 可在 [Google Auth Platform Clients](https://console.cloud.google.com/auth/clients) 配置。回调必须精确匹配是 [Google OIDC 的协议要求](https://developers.google.com/identity/openid-connect/openid-connect)。未来配置 Auth0 Google 时，Google 回调使用 Auth0 `/login/callback`，Auth0 Application 回调才是本平台 `/api/auth/callback`；[Auth0 文档](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/google)说明这两层配置。Supabase Google 使用项目 `/auth/v1/callback`，见 [Supabase Google 配置](https://supabase.com/docs/guides/auth/social-login/auth-google)。三条路径不能混用回调地址。

## 1. CLI 管理员登录与读取控制面

```bash
mx-env run --no-global -f .env.auth-e2e.local -- node packages/optimus-cli/bin/optimus.mjs \
  auth admin-login --as admin --account-env AUTH_E2E_ADMIN_ACCOUNT \
  --password-env AUTH_E2E_ADMIN_PASSWORD --captcha-id cli-dev --verify-code 1234 --json

pnpm --silent optimus api call GET /api/auth/control/summary --as admin --expect-status 200 --json
pnpm --silent optimus api call GET /api/auth/onboarding/catalog --as admin --expect-status 200 --json
```

Agent 检查 HTTP 与业务 code、用户是否为超管，以及 `google-main` 是否已经存在；存在时用控制面的 configuration/status/binding 接口更新，不重复创建 Connection。示例验证码只适用于当前服务器允许开发环境直通的情形。

## 2. CLI Plan → Apply

[`examples/google-plan.json`](examples/google-plan.json) 只有公开字段和环境变量引用：

```bash
mx-env run --no-global -f .env.auth-e2e.local -- node packages/optimus-cli/bin/optimus.mjs \
  api call POST /api/auth/onboarding/manual/plan --as admin \
  --body-template packages/optimus-cli/examples/google-plan.json --expect-status 201 --json
```

Agent 核对返回的 `runId`、`plan.version`、公开预览和 actions。Plan 固定 `realmKey=default-client`、`connectionKey=google-main`、`isDefault=false`；该绑定不会替换当前默认密码入口。

将这次返回的公开 runId/version 传给 Apply；以下两个占位符应替换为这次 Plan 的实际结果：

```bash
OPTIMUS_AUTH_ONBOARDING_RUN_ID='<runId>' OPTIMUS_AUTH_ONBOARDING_PLAN_VERSION='<plan.version>' \
mx-env run --no-global -f .env.auth-e2e.local -- node packages/optimus-cli/bin/optimus.mjs \
  api call POST /api/auth/onboarding/manual/apply --as admin \
  --body-template packages/optimus-cli/examples/google-apply.json --expect-status 201 --json

pnpm --silent optimus auth methods --realm default-client --expect-status 200 --json
```

这些控制面 POST 当前使用 Nest 默认 HTTP 201，响应业务 code 仍应为 200。Agent 检查 Apply `status=completed`、`methods` 包含 `kind=google/connectionKey=google-main`，并保留 requestId。Apply 会验证 discovery；它只说明平台配置完成，真实 OAuth 登录仍需下一步。

## 3. Google 浏览器授权 → 接回 CLI

发起登录：

```bash
pnpm --silent optimus auth begin --realm default-client --connection google-main --as google-user --expect-status 200 --json
```

用户在本机可通过 CDP 访问的普通 Chrome 中打开返回的 `authorizationUrl`，完成真实 Google 登录。授权完成后浏览器到达固定平台 callback，API 验证 state/nonce/签名并签发平台 Cookie。不要在浏览器已经消费回调后让 CLI 重放授权码。

为 CLI 提供这个浏览器的 loopback CDP 地址，可使用一个本地普通 Chrome 配置：

```bash
open -na 'Google Chrome' --args --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=9222 --user-data-dir="$HOME/.optimus-cli/browser"

OPTIMUS_BROWSER_CDP_URL=http://127.0.0.1:9222 \
pnpm --silent optimus session import-browser --as google-user --expect-status 200 --json
```

CLI 只读取当前 Gateway 可使用的 `clientAccessToken/clientRefreshToken/authPendingLink`，不导入 Google 的 Cookie，也不输出 Cookie 值；导入前通过真实 `/api/auth/session` 核实。只有返回 `data.imported=true` 且 `data.session.authenticated=true` 才表示接回成功。验证失败保留原 actor 状态。CLI 断开自己的 CDP 连接，保留浏览器和页面。

当前 Playwright/CDP 接回针对普通 Chrome 持久化上下文；首版不支持已有无痕上下文。使用同一普通 Chrome 配置完成授权与导入。Google callback 的 host 必须与 CLI Gateway origin 相同，否则 host-only Cookie 不会进入此 Gateway 的身份上下文。

## 4. CLI 验证可用与管理员控制

```bash
pnpm --silent optimus auth session --as google-user --expect-status 200 --json
pnpm --silent optimus api call GET /api/client-user/me --as google-user --expect-status 200 --json
pnpm --silent optimus auth refresh --as google-user --expect-status 200 --json
```

Agent 检查前后 `userId` 一致、会话已认证、Cookie 没有暴露。接着退出并用同一 Google 账号再次登录、导入，验证准确身份仍解析到相同 userId。

在已登录状态通过 CLI 停用 Connection：

```bash
printf '%s' '{"enabled":false}' | pnpm --silent optimus api call POST \
  /api/auth/control/connections/google-main/status --as admin --body-stdin --expect-status 201 --json
pnpm --silent optimus auth methods --json
pnpm --silent optimus auth session --as google-user --json
pnpm --silent optimus api call GET /api/client-user/me --as google-user --expect-status 401 --json

printf '%s' '{"enabled":true}' | pnpm --silent optimus api call POST \
  /api/auth/control/connections/google-main/status --as admin --body-stdin --expect-status 201 --json
```

Agent 检查停用后公开入口消失、旧会话不可用，重新启用后入口恢复；重新启用不会恢复已撤销的旧会话。最后真实重登验证可用，再退出和清理本地 actor。以上命令是可组合的调用方式，不作为固定 CLI 测试引擎或 CI 工作流。

闭环完成后在验收记录中分别报告：配置已应用、公开入口已发布、真实 Google 回调成功、CLI 会话接回成功、再次登录同 userId、刷新／退出与管理员启停有效。缺任一项都不合并成“Google 已验收”。
