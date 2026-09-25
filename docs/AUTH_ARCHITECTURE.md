# C 端身份架构

> 当前实现说明，最后更新：2026-09-25。先阅读一页式的
> [C 端认证架构图](AUTH_ARCHITECTURE.html)，再按需查阅本文；平台总体拓扑见
> [`ARCHITECTURE.md`](../ARCHITECTURE.md) 与 [平台总架构图](ARCHITECTURE.html)。

## 一句话

第三方身份 Provider 只证明用户是谁；平台把它映射为内部 `ClientUser`，再签发唯一可进入
业务链路的可撤销平台 session。

```text
Provider 身份 → External Identity → ClientUser → Platform Session → Cookie / L2 业务
```

## 当前边界

| 概念 | 当前事实 |
|---|---|
| 默认认证入口 | Realm `default-client`，用户目录 `default-client-users` |
| Connection | 一个可启停、绑定、归档的真实登录方式配置，例如 `auth0` |
| Driver | 已部署协议实现，例如 `generic-oidc`、`supabase-jwks`、`local-password` |
| 内置密码 | `username-password` 是可选 Connection，不是强制默认能力 |
| Secret | `credentialRef` 指向 write-only Credential Store；浏览器、列表、审计都不回显明文 |
| 内部用户 | `ClientUser` 是稳定业务主键；外部身份以 `domain + connection + issuer + subject` 唯一映射 |

管理员 Auth、管理员 SSO 与服务身份 token 是独立体系，不属于本文范围。

## 交付状态

- **已完成**：Auth API、Auth Console、Realm discovery、Auth0/Supabase 真实 Provider、可选内置 `username-password` Provider、SQLite + Memory 以及 MySQL + Redis 闭环。
- **已完成**：历史本地用户迁移到 Auth-owned identifier/credential，保留原 `ClientUser.userId`；停用、归档、恢复和 session 撤销均已验证。
- **已移除**：`/client-user/login`、`/client-user/register`、`/client-user/refresh`，刷新统一使用 `/auth/session/refresh`。
- **后续 change**：`portal-auth-consumption` 负责 Portal、`auth-ui` 和 SDK 的动态 discovery、原生注册表单与旧调用方迁移。当前仓库仍保留 7 个消费文件、18 处旧引用，并由 `pnpm check:legacy-client-auth` 约束在已登记边界内。

## 三种已验证的 C 端入口

### Auth0：托管登录页

```text
C 端 SDK begin("auth0")
  → 平台生成 state / nonce / PKCE
  → Auth0 Universal Login
  → /api/auth/callback
  → 平台验证 ID Token
  → HttpOnly Platform Cookie
```

Auth0 的 Client ID、Client Secret、Issuer 与 Callback URL 仅在 Auth Console 配置。C 端只使用
`realmKey=default-client` 和管理员绑定的 `connectionKey`，不持有 Auth0 Secret。

### Supabase：宿主 SDK 交换

```text
C 端 Supabase SDK 登录
  → 短期 Supabase JWT
  → 平台 begin("supabase") / complete(accessToken)
  → JWKS 验证
  → HttpOnly Platform Cookie
```

浏览器只可持有 Supabase Publishable Key；Secret Key、PAT 与管理凭据不进入浏览器。

### 用户名密码：内置 Provider

用户名密码通过 username-password Connection 的 credential transaction 进入 local-password Driver，
再映射为 External Identity、ClientUser 与平台 Cookie。旧 client-user 登录、注册和刷新端点已删除；
注册属于 Auth Realm 的 Connection endpoint，刷新属于 Auth session endpoint。Portal 和登录 SDK 将在
后续独立重构中消费这些 Auth API。

本地密码的认证事实不再写入业务用户表：`AuthLocalIdentifier` 保存规范化查找 HMAC 和状态，
`AuthLocalCredential` 保存 bcrypt 等单向哈希及版本信息；`ClientUser` 只保留业务资料和生命周期。
新用户通过 `POST /auth/realms/:realmKey/connections/:connectionKey/register` 原子注册并立即建立
平台 Cookie；登录通过 begin → credential transaction → complete；响应不含密码、哈希或平台 token。

## Connection 生命周期

```text
enabled → disabled → archived
archived → restored disabled → explicit enabled
```

- 停用或归档会关闭 binding 并撤销该 Connection 的活跃平台 session。
- 恢复不会自动开放登录。
- 测试 Connection 与正式 Connection 分开显示，且不会成为默认登录入口。
- 连接不做日常硬删除，因为身份映射、事务、session 与审计都会引用它。

## 管理员操作

1. 在 Auth Console 的“接入供应商”选择 Auth0、Supabase 或用户名密码。
2. 先生成 Plan，核对要创建的 Connection 与 Realm binding，再确认写入。
3. 既有 Auth0/Supabase Connection 可在正式列表点“编辑”：公开配置整体替换；Secret 留空即保留，填写新值即轮换同一 `credentialRef` 的版本。
4. 仅“维护与迁移”保留原始 Credential、Connection、Realm 工具，用于迁移与故障恢复。

## Profile 资料行为

Provider 展示资料会标准化并写入外部身份快照。首次外部登录只会补空 ClientUser.nickname 和 avatar；
后续登录刷新快照但不会覆盖用户手工资料。统一 Profile View 优先使用 ClientUser 展示资料，必要时
回退外部快照。外部 email 带 provider 来源与验证状态展示，不会成为平台 username、email、phone，
也不会触发自动账号合并。

## 部署与验证

- 本地：SQLite + Memory Cache 支持持久化业务/Auth 数据的单进程体验；Cache 中的一次性事务与撤销状态不跨进程共享。
- 生产：MySQL migration + 共享原子 Cache（通常 Redis）+ 独立 AUTH_SECRET_ENCRYPTION_KEY
  与 32-byte base64 AUTH_IDENTIFIER_LOOKUP_KEY。
- 每个 Auth migration 必须对临时空 MySQL 执行完整 `migration:run`；历史 migration 不得依赖当前 Entity 元数据。
- Provider 真实验收使用 `scripts/auth-provider-real-e2e.mjs`；E2E 凭据只在忽略的本地环境文件或 CI Secrets 中存在。
- 内置密码 Console + API 验收使用 `scripts/auth-local-password-e2e.mjs`；CI 矩阵覆盖 SQLite/Memory 和 MySQL/Redis。

## 扩展

Provider Catalog 与 Contract 先在 monorepo 内维护。第一方/审核通过的 Driver 在部署期注册；
不允许控制台动态下载 npm 包。开发者私有协议可通过受服务身份保护的 `remote-provider` 返回
`VerifiedExternalIdentity`，但不能直接访问 Auth DB 或平台 session。
