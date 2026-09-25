# C 端 Auth 使用说明（当前边界）

## 已交付的 Auth API

平台的唯一认证链路是 Realm → Connection → Provider Runtime → External Identity → ClientUser →
Platform Session。浏览器只接收 `HttpOnly` 的 `clientAccessToken` / `clientRefreshToken` Cookie，
前端不得读写平台 token、Provider token、Secret 或密码。

已交付入口：

- `POST /api/auth/realms/:realmKey/begin`
- `POST /api/auth/transactions/:transactionId/complete`
- `POST /api/auth/realms/:realmKey/connections/:connectionKey/register`
- `POST /api/auth/session/refresh`
- `GET /api/client-user/me`、`GET /api/client-user/profile`、`POST /api/client-user/logout`

旧的 `/api/client-user/login`、`register`、`refresh` 已删除，不应在新代码中调用。Portal、
`auth-ui` 和动态登录 SDK 的完整迁移由后续 `portal-auth-consumption` change 负责。

## 已交付的 Provider

| Provider | 浏览器动作 | 平台动作 |
|---|---|---|
| Auth0 / OIDC | 跳转托管登录页 | 固定 callback 消费一次性 state/code，验证 ID Token |
| Supabase | 宿主 Supabase SDK 登录后提交短期 JWT | 使用管理员配置的 issuer/JWKS 验签并兑换平台 Cookie |
| username-password | 提交公开 Policy 允许的 identifier/password | `local-password` Driver 查询 Auth-owned identifier/credential |

## SDK core 当前能力

`@optimus/client-sdk` 是无框架的协议客户端：

```ts
const client = createOptimusClient({ realmKey: 'default-client' });
const transaction = await client.auth.begin('username-password');
const user = await client.auth.complete(transaction.transactionId, {
  identifier: 'alice',
  identifierKind: 'username',
  password: 'password-from-form',
});
const current = await client.auth.me();
await client.auth.logout();
```

SDK 不保存 token；`BaseHttpService` 在收到 401 时使用 Cookie 调用
`/auth/session/refresh` 并重放一次原请求。页面、表单、路由跳转和 Supabase bridge 由宿主应用
负责。动态 discovery、原生注册 helper 和 Portal UI 迁移属于后续 change，当前不要把旧
`useAuth().login/register` facade 当作新 API 示例。

## 资料与账号规则

- `ClientUser` 是业务用户主键；Auth-owned 表保存本地 identifier 和 credential。
- Auth0/Supabase 的 name、avatar、preferred username 等只作为展示资料快照。
- 首次外部登录只补空的 nickname/avatar，之后不覆盖用户手工修改。
- 相同 email、手机号、昵称或头像不会自动合并账号；合并必须是未来显式绑定流程。
- `document.cookie` 不应包含平台 token；密码和外部 access token 只存在于一次认证请求。

## 本地与生产

- 本地 SQLite + Memory Cache：支持单进程持久化业务/Auth 数据和完整逻辑验收；Cache 状态不跨进程共享。
- 生产 MySQL + Redis（或其它共享原子 Cache）：必须配置 `AUTH_SECRET_ENCRYPTION_KEY` 和
  32-byte base64 `AUTH_IDENTIFIER_LOOKUP_KEY`。
- 管理员在 Auth Console 配置 Connection、Realm binding 和 write-only Credential；浏览器只拿
  公开 Provider 参数，不能拿管理 PAT、Auth0 M2M Secret 或 Supabase Secret Key。
<!-- End of current Auth boundary documentation -->
