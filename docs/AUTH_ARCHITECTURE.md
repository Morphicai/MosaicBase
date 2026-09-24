# C 端 Auth 架构

## 1. 状态与范围

本文定义平台 C 端身份的目标架构，作为后续 Auth OpenSpec 变更的共同技术依据。
它不改变管理员 Auth、管理员 SSO 或服务间 service token 的信任模型。

当前代码中的 `ClientUserService`、平台自签 client JWT 和 `/auth/introspect` 是迁移起点，
不是目标边界。目标是让任意 C 端业务服务只认平台内部用户与平台会话，而不感知
Supabase、Auth0、微信、手机号或开发者自定义身份源。

## 2. 设计原则

1. **认证、身份目录、会话、授权分离。** Provider 只能证明外部身份；业务授权
   只能由平台策略决定。
2. **外部身份不是内部主键。** 内部 `ClientUser` 是稳定主键；外部身份通过
   `connectionId + issuer + subject` 映射。
3. **真实配置与协议实现分离。** `supabase-jwks` 是 Provider Driver；某个开发者
   的 Supabase Project 是 Auth Connection，二者不是同一个概念。
4. **多 Provider 显式启用，默认收敛。** Realm 可以启用多个 Connection，但产品
   可只暴露一个默认入口；不让客户端提交任意 issuer、JWKS URL 或密钥配置。
5. **最小化密钥暴露。** AppSecret、OIDC client secret、短信密钥只以
   `credentialRef` 由 Secret Store 解析；不回显、不写日志、不进入浏览器。
6. **Fail closed。** 验证失败、会话撤销、Provider 未启用、内部自省不可达时，
   受保护操作必须拒绝，不得降级放行。

## 3. 核心术语与所有权

```text
Provider Driver
  └─ 通用协议实现：generic-oidc / supabase-jwks / wechat / phone-otp

Developer Organization（后续控制面；当前仅预留）
  └─ Auth Connection
       └─ 一个真实三方账号：某 Supabase Project、Auth0 Tenant、微信 AppID

Auth Realm
  └─ 某 C 端入口的登录策略：绑定哪些 Connection、默认入口、Cookie/会话策略

Identity Domain
  └─ 一套用户目录边界；当前默认“一产品一套”，未来可显式让多个 Realm 共享

ClientUser
  └─ 平台内部稳定用户主键

External Identity
  └─ UNIQUE(identityDomainId, connectionId, issuer, subject)

Platform Session
  └─ 由 auth-service 签发，带 realm、audience、sid、内部 userId
```

`Identity Domain` 和 Connection 的 owner scope 是未来多 App/开发者组织所需的预留边界，
不代表本期实现跨 App 账号中心、开发者组织或自助控制面。本期由系统管理员配置
Connection 与 Realm。
同 email、昵称、手机号或头像不会自动合并两个 ClientUser；用户必须证明已有会话与
待绑定身份后才能主动链接。

## 4. 运行时拓扑

```text
C 端应用 / @optimus/client-sdk
                │
                ▼
             Gateway
                │
                ▼
          auth-service
   ┌────────┬───────┬──────────┬──────────┐
   │        │       │          │          │
   ▼        ▼       ▼          ▼          ▼
Realm    Provider  Identity   Session   Audit
Resolver Runtime   Directory  Service
   │        │          │          │
   │        ├──────► Secret Resolver ──► Secret Store
   │        ├──────► Auth0 / Supabase / 微信 / SMS
   │        └──────► Remote Provider（可选）
   │
   └──────────────────────────────► Cache contract + Auth DB

L2 服务 ── service identity + grant ──► internal introspection ──► auth-service
```

Gateway 只定位 Realm、路由请求和转发平台 Cookie；它不解析第三方 token，也不能
读取 Provider Secret。L2 服务不直读 Auth DB，也不调用外部 Provider。

## 5. auth-service 内部模块

| 模块 | 职责 | 允许交互 | 禁止交互 |
|---|---|---|---|
| `auth-control-plane` | 管理 Connection、Realm、启停、轮换与权限 | Auth DB、Secret Resolver、Audit | 直接签发 C 端 token |
| `realm-resolver` | 由 appId/域名定位 Realm 与允许的 Connection | Auth DB、Transaction | 接收客户端 issuer/JWKS URL |
| `provider-registry` | 将 Connection 解析到已允许的 Driver | Driver allowlist | 运行时下载任意 npm |
| `auth-transaction` | state、nonce、PKCE、一次性 code、OTP challenge | Cache contract、Provider Runtime | 直接建立用户 |
| `provider-runtime` | 调用 Driver，取得验证后的身份 | Secret Resolver、外部 IdP | 写业务库、分配权限、签 JWT |
| `identity-directory` | 映射/创建 ClientUser、身份绑定 | Auth DB、Session Service | 调用外部 Provider |
| `session-service` | 签发、刷新、撤销 `sid` 会话 | Cache contract、Auth DB、Key Resolver | 使用外部 token 作为业务会话 |
| `introspection-service` | 服务身份保护的内部 token 校验 | Session、Directory | 匿名暴露全部用户资料 |
| `phone-otp` | OTP、手机号规范化、限流、短信 adapter | Cache contract、SMS adapter、Directory | 把外部资料手机号自动当登录身份 |
| `risk-policy` | 基于动作与认证证据决定 step-up | Session、Directory | 直接处理某厂商协议 |
| `auth-audit` | 认证/绑定/撤销审计 | 所有模块、Audit DB | 写入原始凭据或密钥 |
| `secret-resolver` | 经 credentialRef 临时解析密钥 | Secret Store | 向 API/日志回显明文 |

## 6. Provider 契约

所有 Driver 只实现两阶段协议：

```text
begin(context)
  → redirect / challenge / credential-request

complete(transaction, input)
  → VerifiedExternalIdentity {
      connectionId, issuer, subject, authenticatedAt, evidence, profile
    }
```

认证编排固定为：

```text
Realm → Connection → Driver → VerifiedExternalIdentity
      → Identity Directory → Platform Session → Cookie/Bearer response
```

首批 Driver：

- `generic-oidc`：Auth0、Keycloak、ZITADEL、Logto 等。使用 Authorization Code +
  PKCE、state、nonce、Discovery 与 JWKS。
- `supabase-jwks`：仅接受已配置 Supabase 项目的非对称 JWT/JWKS；默认严格允许
  `RS256` 与 `ES256`（Connection 配置可进一步收窄），不接收 shared signing secret。
- `generic-oidc` 的 Auth0 Connection 支持两条受控入口：浏览器 Authorization Code +
  PKCE，或已配置 `accessTokenAudience` 的 SPA access-token exchange。后者只校验
  固定 issuer/JWKS/audience，ID token 不能冒充 API access token。
- `wechat-web` / `wechat-mini`：服务端使用受保护 AppSecret 交换一次性 code；优先
  `unionid`，没有时用 app-scoped `openid`。`session_key` 不出服务端。
- `phone-otp`：验证码短 TTL、单次使用、哈希保存，按手机号/IP/Realm 限流；手机号在
  Identity Domain 内是当前登录绑定，不是永久自然人主键。

OAuth/OIDC 使用 Authorization Code + PKCE、精确 redirect URI、state 与 nonce。
JWT 需要限定算法、校验 issuer/audience/type，避免 token substitution。
参见 [RFC 9700](https://www.rfc-editor.org/info/rfc9700/) 和
[RFC 8725](https://www.rfc-editor.org/rfc/rfc8725.html)。

## 7. 平台会话与内部自省

平台 session 是唯一能进入 Gateway/L2 业务链路的用户凭据：

```text
iss = auth-service
aud = auth realm
sub = internal ClientUser ID
sid = 可撤销平台会话
amr / auth_time = 认证方式与认证时间
```

- 浏览器默认使用 HttpOnly、Secure、明确 SameSite 策略的 Cookie。
- 外部 access token、refresh token、微信 session_key 不写入 SDK 存储，也不透传 L2。
- 退出、踢人、Connection 停用、疑似泄露都撤销 `sid`。
- 外部身份换得的平台 session 不得越过外部凭据有效期无限续期；SDK 仅在外部 session
  刷新后重新兑换。
- Provider 返回 `expiresAt` 时，平台 access/refresh session 都取 Provider 剩余有效期、
  Realm 策略和平台上限中的最小值；带 `sid` 的 refresh token 必须验证 refresh audience、
  `token_use`、session、Realm 与 Connection 状态后才能轮换。
- 内部 introspection 必须带服务身份与必要 grant。当前匿名 `/auth/introspect` 仅作为
  迁移兼容对象，不能成为目标接口；标准 introspection 端点也要求访问受授权保护，见
  [RFC 7662](https://www.rfc-editor.org/info/rfc7662/)。

## 8. 扩展模型

```text
@optimus/auth-provider-contract
  ├─ 官方/受审核 npm Driver（部署期 allowlist）
  └─ Remote Provider Driver（开发者独立微服务）
```

- npm Driver 只面向平台自身或审核过的二方代码，在构建/部署时安装；禁止控制台填包名后
  热加载。
- Remote Provider 面向开发者私有用户库与遗留 SSO。auth-service 主动调用其固定 HTTPS
  地址，使用服务身份；该服务须有 `identity:assert` grant，只能返回
  `VerifiedExternalIdentity`。
- 两种扩展都必须通过同一契约测试、超时、重放、密钥泄露和审计测试。

当前 npm Driver 的部署开关是 `AUTH_NPM_PROVIDER_ALLOWLIST`（逗号分隔的 **Driver key**，
不是 npm 包名）。Registry 只接收已由应用模块导入的 Driver；环境变量列出却没有实际注册的
Driver 会使启动失败，数据库配置也无法 `require()`、下载或执行包代码。

`remote-provider` Connection 需要固定的 `remoteService` 与 HTTPS `endpoint`（本地测试例外）。
该服务必须在服务目录中 enabled 且显式拥有 `identity:assert`；Auth 调用时携带服务身份和
transaction ID，Remote Provider 必须用自身服务身份在响应头
`X-Optimus-Service-Assertion` 回签。Auth 会在响应后再次读取 grant，移除授权立即生效。

`@optimus/client-sdk` 现在以 `createOptimusClient({ apiBaseUrl, realmKey, appId })` 显式创建。
它只管理 Cookie 会话的状态与事件，不读写任何平台/外部 token，也不决定宿主应用如何跳转。
Supabase 与微信 bridge 为可选、注入式入口；`optimus-next` 作为首个消费者在自身代码中维护
兼容 facade，而不是要求 SDK 恢复全局单例。

## 9. SDK 与角色旅程

`@optimus/client-sdk` 是第三方 C 端唯一推荐入口：

```ts
const client = createOptimusClient({ appId, apiBaseUrl })
```

- 核心 SDK 无 React/Next/供应商依赖；Supabase 和微信作为可选 bridge。
- SDK 同步外部登录态、平台会话、`me()`、登出和认证事件；不读写平台 token。
- 系统管理员管理 Driver、审计、全局策略与撤销；不能回显开发者 Secret。
- 第一方开发者开发审核过的 npm Driver；第三方开发者配置自己的 Connection 并消费 SDK，
  私有协议以 Remote Provider 扩展。
- 终端用户只看见 Realm 允许的登录入口，可主动绑定额外身份，不接触 Provider 配置。

## 10. 基础设施与部署

Auth 先按上述模块在现有 API 中逻辑隔离，随后拆为独立 `auth-service`。物理拆分前必须
具备：

1. 现有 Cache contract 的原子状态能力：认证事务、OTP、限流、JWKS 缓存、session revocation；生产通常由 Redis provider 实现，但 Auth 不直接 import Redis SDK；
2. Secret Store：写入、轮换、审计、零回显；
3. Auth DB 迁移与数据所有权；
4. Gateway 到 auth-service 的显式路由与健康检查；
5. 内部 introspection 的服务身份认证与高可用策略。

Keycloak、ZITADEL、Logto 等是可选的独立、自托管 IdP，通过 `generic-oidc`
Connection 接入；不嵌入 auth-service。ZITADEL 的 identity brokering 和自托管依赖说明
可参考 [Identity Brokering](https://zitadel.com/docs/concepts/features/identity-brokering) 与
[Self-hosting Requirements](https://zitadel.com/docs/self-hosting/manage/requirements)。

### 本地开发模式与 Auth Console

本地开发可以不启动 MySQL 与 Redis：`DATABASE_PROVIDER=sqlite`（或不配置外部数据库）
配合 `CACHE_PROVIDER=memory` 即可运行 Auth 业务逻辑。该组合只支持单进程开发与测试：
进程重启会丢失认证事务、JWKS 缓存与撤销状态，不能用于生产，也不能用于多副本部署。

SQLite 模式下，TypeORM `synchronize` 先建立表结构；管理员完成安装向导时，
`SeedRunnerService` 在同一个 setup 事务中写入最小的 Identity Domain、Realm、
`legacy-local-password` Connection 和默认绑定。它不再依赖应用启动时的 SQLite 专用
写入钩子，因此安装失败不会留下半套 Auth 基线。MySQL 的兼容 migration 复用同一份
静态基线，并单独迁移已有外部账号映射。真实 Auth0/Supabase Connection 由系统超级管理员从
`/auth-console` 创建、绑定到 Realm 并启用：

1. 先创建 write-only Credential（需要 client secret 时）；页面之后只显示引用和版本，绝不回显内容；
2. 创建 Auth0/OIDC 或 Supabase Connection，填写固定的 issuer、JWKS URL、audience 等公开配置；
3. 创建或选择 Realm，并把 Connection 显式绑定为可用入口；
4. 通过 Runtime 的 `begin`/`complete` 或 OIDC callback 完成真实 Provider 验收。

控制台的“SQLite · Memory · 单进程开发”标识只解释当前运行条件，不能将生产环境降级。
生产必须使用受迁移管理的 MySQL 与支持原子操作的 Redis Cache provider，并为
`AUTH_SECRET_ENCRYPTION_KEY` 配置独立、稳定的密钥材料。

Auth0、Supabase、微信、手机号和 Remote Provider 的真实 Connection、credentialRef
与所有 secret 都是管理员/开发者拥有的配置，绝不属于种子数据。种子只提供不含凭据的
`legacy-local-password` 兼容入口；已有外部账号的迁移属于版本化 data migration，
不会在干净安装时伪造身份。

### 真实 Provider 验收与凭据边界

`scripts/auth-provider-real-e2e.mjs` 是真实租户的手动/CI 验收入口；本地从
`.env.auth-e2e.local`（参见 `.env.auth-e2e.example`）读取测试凭据。它严格区分：

- `AUTH0_PROVISIONER_*`、Supabase MCP/PAT 与仅供 E2E 的
  `SUPABASE_E2E_PROVISIONER_SECRET_KEY` 都只用于创建、修复或删除带
  `morphix-e2e` 标记的测试资源；Auth Runtime、SDK 和生产业务代码不读取这些变量；
- Auth0 业务 Application 的 `clientSecret` 由该脚本通过控制面写进平台的
  write-only Credential Store；
- Supabase 浏览器只使用 Project URL 与 Publishable Key，平台只验证固定 JWKS；若
  E2E provisioner key 存在，脚本会创建一个已确认的随机测试用户并在验收结束后删除，
  因此不需要维护长期测试用户密码；
- GitHub Actions 的 `Real Auth Provider E2E` 仅可手动触发，凭据来自 Actions
  Secrets；普通 PR 继续只跑无外部依赖的 fixture 测试。

Portal 的 Auth0 用户入口通过 `NEXT_PUBLIC_OPTIMUS_AUTH0_CONNECTION_KEY` 启用。
管理员为 Realm 配置固定 `completionRedirectUri`（推荐 `/auth/callback`）；Portal
只从自身 sessionStorage 恢复已校验的站内 return path，不能将浏览器参数透传给
Provider 或平台 callback。

## 11. OpenSpec 实施拆分

| 变更 | 负责范围 | 依赖 |
|---|---|---|
| `auth-core-control-plane` | Connection/Realm/Identity Domain、Secret Resolver、Directory、Session、内部 introspection、Redis 前置 | 无 |
| `auth-provider-runtime` | Provider contract、Registry、OIDC/Auth0 与 Supabase Driver | core |
| `auth-local-identity-providers` | 微信网页/小程序、phone-otp、SMS adapter | core + provider runtime |
| `auth-provider-extensions` | npm allowlist、remote Provider、`identity:assert` | core + provider runtime |
| `client-auth-sdk` | 显式 SDK 实例、认证 API、Supabase/微信 bridges、optimus-next 迁移 | core + provider runtime |
| `auth-service-extraction` | 独立 Nest 应用、Gateway 路由、部署/HA、旧接口迁移 | 前述变更至少完成核心与首个真实 Provider |

当前已落地的 Provider Runtime 位于 `@optimus/auth-provider-contract` 与
`optimus-api/src/system/client-auth/providers/`：Registry 只允许部署期 allowlist 中的
Driver，OIDC/Auth0 与 Supabase 都先产出 `VerifiedExternalIdentity`，再统一经过身份目录和
平台 session。Provider 返回值不包含外部 access/refresh token，JWKS 仅通过 Cache contract
缓存，Auth 模块不直接依赖 Redis SDK。

### 当前 Provider HTTP 闭环

| 接口 | 用途 | 安全边界 |
|---|---|---|
| `POST /api/auth/realms/:realmKey/begin` | 开始已绑定 Connection 的认证 | 客户端最多提交绑定好的 `connectionKey`；不能提交 Driver、issuer、JWKS URL 或配置 |
| `POST /api/auth/transactions/:transactionId/complete` | 完成 Supabase 等 token-exchange Driver | transaction 单次消费；响应只返回安全用户资料，平台 token 仅写入 HttpOnly Cookie |
| `GET /api/auth/callback` | 固定 OIDC callback | 用单次 `state` 找回 transaction，设置 Cookie 后仅跳转到 Realm 预配置的 `completionRedirectUri`（缺省为同源 `/`） |
| `POST /api/auth/control/connections/:connectionKey/status` | 系统管理员启停 Connection | 停用 binding、撤销该 Connection 的 active session，并在 session 校验时立即阻断 |

`completionRedirectUri` 是管理员保存的 Realm 配置：仅支持同源相对路径，或 HTTPS 绝对地址
（非生产环境可为 `localhost`/`127.0.0.1` 的 HTTP）。它不是前端可传参数，以避免登录后的
开放重定向。

微信网页端 `wechat-web` 的 Connection 使用公开 `appId`/固定 `redirectUri`，AppSecret 放在
`credentialRef`；小程序 `wechat-mini` 只接收 `wx.login` code。两者的 code 都只在服务端换取
微信结果：`unionid` 存在时优先作为 subject，缺失时使用应用范围 `openid`；`session_key`、微信
access/refresh token 永远不会到浏览器、SDK、L2 或 API JSON。

手机号 OTP 当前只保留可替换的 `SmsSender`/`FakeSmsSender` 契约，尚未选择或调用真实短信厂商。
Fake Sender 仅供开发与测试，不能作为生产环境发送失败时的降级路径。

实施时每个变更独立迁移、独立测试与独立回滚；不以“完成所有 Provider”为单一大版本发布条件。

## 12. 当前验收基线

核心实现合入前至少执行以下检查：

```bash
pnpm --filter nest-service test
pnpm --filter @optimus/server-sdk build && pnpm --filter @optimus/server-sdk test
pnpm --filter @optimus/service-auth-guard test
pnpm check:perm-sync
pnpm check:perm-codes
pnpm check:sdk-usage
pnpm check:ports
openspec validate auth-core-control-plane --strict --no-interactive
```

MySQL 验收库必须从空库执行 `pnpm --filter nest-service migration:run`，随后执行
TypeORM `schema:log` 并确认输出 `Your schema is up to date`。接口级 session 闭环应验证
注册、登录、`/client-user/me`、注销，以及注销后使用原 Cookie 返回 401；验收完成后删除临时库。
