# Design

## Context

Auth API 已提供 Realm method discovery、begin/complete、内置密码注册、session refresh 与统一
Profile View。Portal 仍有已删除旧端点调用，`auth-ui` 直接调用旧登录 URL；
`@optimus/client-sdk` 的 Auth 面与业务 SDK 同包。当前 C 端 Auth 地图见
`docs/history/birdview/architecture.json`，它只描述已实现事实，本设计中新增的包和接口尚未实现。

## Goals / Non-Goals

**Goals:**

- 独立 `@optimus/auth-sdk` 与依赖它的 React `@optimus/auth-ui`；Portal 可快速接入，其他项目可只用 SDK 自定义。
- Realm 的公开配置是登录方式唯一事实源；首批第三方直接使用 Google，密码方式沿用现有 Auth Runtime。
- 浏览器通过 HttpOnly 平台 Cookie 认证；服务端可按请求查询可信用户并渲染初始状态。
- SDK 的核心协议和状态模型不依赖浏览器全局变量，预留不同会话传输的适配边界。

**Non-Goals:**

- 本次不创建 `auth-next`、`auth-native`、React Native UI 包，也不实现原生 token 交付、
  App Link 回跳或移动端安全存储。它们只作为未来兼容性约束影响核心 SDK 形状。
- 不实施 Apple、Microsoft、邮箱验证码免密登录或 Auth 独立服务拆分。
- 不让 Portal／SDK 配置上游 issuer/JWKS、验证 Google token、合并账号或签发平台 session。
- 不删除现有 Auth0/Supabase 历史数据或按 email 自动合并身份；新登录链路不依赖它们。

## Decisions

### 1. 包依赖与运行环境

`@optimus/auth-ui → @optimus/auth-sdk → 平台 Auth API`。Portal 可以只安装 `auth-ui`，
需要自定义交互的项目直接使用 `auth-sdk`。仓库内调用方直接迁至 Auth SDK，并删除
client-sdk 的旧 Auth 面；Auth SDK 不依赖 client-sdk 的业务、存储或 Provider bridge。
项目尚未上线，不为旧 API 形状保留委托层。

Auth SDK 导入时不得读取 `window`、`document`、`navigator`、`localStorage` 或 Next/React 模块，
不得创建跨请求的用户单例。核心使用注入的请求传输和会话传输；浏览器 Cookie 客户端与
请求级服务端客户端由同一包的明确入口创建。服务端客户端只消费当前请求的 Cookie，
不在 Server Component 中尝试写 Cookie。未来 React Native 可接不同传输和安全存储实现，
但本次不发布它们。

### 2. 公开配置与 Google Connection 的确定关系

Auth Connection 增加明确的 `methodKind`（首批 `google`、`password`），与内部 `driverKey`
分开。`connectionKey` 指向一套 Google Client ID、受保护的 Secret 引用和固定回调配置；
Realm-Connection Binding 决定该项目是否可用、默认项和展示顺序。浏览器只传已发现的
`connectionKey`，后台在每次 begin 时重新校验 Realm、Binding、Connection、Driver 和配置。
UI 不从 issuer、环境变量或按钮文本猜测当前支持什么。
迁移时 `methodKind` 对历史 Connection 保持可空，不把既有 generic-oidc 自动标成 Google；
经 Policy 校验的现有 local-password Connection 才可标为 `password`。首批 Portal 的公开配置
只输出 `google`／`password`；历史 Auth0/Supabase Connection 数据留待单独清理，
不会被新 UI 当作已交付的 Google 方式。

新增 `GET /auth/realms/:realmKey/public-config`，返回白名单化的 Realm 名称、配置版本和
`methods`。每个 method 至少包含 `connectionKey`、`kind`、`interaction`、`displayName`、
`displayOrder`；密码方式另带可公开的 identifier/注册 Policy。仅列出已绑定、启用、
非测试／非归档、Driver 已部署且静态配置就绪的 Connection。运行时故障仍由 begin 返回错误。
`public-config` 是唯一公开方式发现入口；删除无人调用的旧 `/methods`。

Google 作为首个直接 Provider 接入现有 Provider Catalog/Onboarding Plan 与通用 OIDC
授权码 + PKCE Runtime；Google 配置的 issuer、redirect URI、Client ID 和 Secret 引用由
管理员维护。Google 回调经服务端验证 state、nonce、签名、issuer、audience 和过期时间，
再按 `(identityDomainId, connectionId, issuer, subject)` 解析 ClientUser 并签发平台会话。
新的 Google 身份不按 email 自动合并到历史 Auth0/Supabase 用户。

### Public API contract

| 入口 | 状态 | 作用 |
| --- | --- | --- |
| `GET /auth/realms/:realmKey/public-config` | 新增 | 返回白名单化 Realm 信息、配置版本与可用 methods；不返回 issuer、JWKS、Secret 或内部服务地址。 |
| `POST /auth/realms/:realmKey/begin` | 保留 | 传 `connectionKey`，后台校验后建立事务并返回 Google 授权地址或内置密码交互描述。 |
| `POST /auth/transactions/:transactionId/complete` | 保留 | 内置密码完成事务并设置平台 Cookie；Google 使用固定回调。 |
| `GET /auth/callback` | 保留 | Google 授权码回调，服务端验证后设置平台 Cookie。 |
| `POST /auth/realms/:realmKey/connections/:connectionKey/register` | 保留 | Policy 允许时内置密码注册并建立平台 Cookie。 |
| `GET /auth/session` | 新增 | 以当前 Cookie 验证会话，返回 `{authenticated, user, realmKey}` 的安全摘要；未登录是明确状态，故障是错误。认证响应禁止共享缓存。 |
| `POST /auth/session/refresh` | 保留 | 轮换平台 Cookie；服务端入口负责透传 `Set-Cookie`。 |
| `POST /auth/session/logout` | 新增 | 撤销当前 session 并清除 Cookie；Portal 迁移后删除旧 `/client-user/logout`。 |

管理端复用现有 Provider Catalog、manual plan/apply、Connection 和 Realm binding 接口，
为 Google 增加配置预览、Secret 引用及就绪校验；不为同一操作建立平行管理 API。

### 3. SDK 公共接口与状态

SDK 使用一致的 `{ data, error }` 结果；预期的未登录返回 `user: null`，网络／后台故障返回
带 `code`、`status`、`retryable` 的错误，不把故障冒充退出。建议接口：

```ts
const auth = createBrowserAuthClient({ apiBaseUrl: "/api", realmKey: "default-client" });
const { data: config } = await auth.getConfig();
const { data: action } = await auth.beginRedirect({ kind: "google", connectionKey: "google-main" });
// 宿主或 auth-ui 导航到 action.authorizationUrl
const { data: { user } } = await auth.getUser();
```

同时提供 `signInWithPassword({connectionKey?, identifier: {kind, value}, password})`、
`register()`、`refreshSession()`、`signOut()`。SDK 隐藏密码方式的 begin/complete 两步，
Google 回调完成后调用 `getUser()`；页面路由和导航仍属于宿主／UI。

`onAuthStateChange(listener)` 返回取消订阅函数。事件为 `INITIALIZED`、`SIGNED_IN`、
`SIGNED_OUT`、`USER_UPDATED`、`SESSION_REFRESHED`，载荷只含不可变的
`{status: initializing|authenticated|anonymous|unavailable, user}`，不含平台或 Google token。
本标签操作立即通知；跨标签仅广播失效信号，各标签重新调用 `getUser()`；窗口重新聚焦也核实。
回调不参与刷新事务的等待链。跨设备撤销在下次请求／核实后反映，本次不提供实时推送。

### 4. SSR 首屏与 Cookie 刷新

`createServerAuthClient({apiBaseUrl, realmKey, requestHeaders, fetch})` 每个请求新建，调用
平台 `GET /auth/session` 取得经后台验证的最小用户资料，认证请求 `no-store`。
`public-config` 可按 Realm/配置版本短时缓存；用户专属响应及带 `Set-Cookie` 的响应不得共享缓存。
Portal 在需要认证内容的页面／布局取得 `initialState` 和 `initialConfig`，传给
`auth-ui`；React hydration 使用完全相同的初始快照，之后浏览器核实并订阅变化。
受保护的 Server Component 自行查询服务端 SDK，不能把客户端 Context 当作授权判据。
浏览器不从 localStorage 中的旧用户资料抢先覆盖 SSR 快照；缺少 SSR 快照时保持
`initializing`，直到平台 `/auth/session` 返回已登录、未登录或不可用结果。

过期 Cookie 的刷新需要宿主的 Proxy、Route Handler 或 Server Function 把新 Cookie 写回浏览器，
并让当前 SSR 请求看到刷新后的会话；Server Component 只读。现有 Next `/api` 代理已透传
请求 Cookie 和后台 `Set-Cookie`，但当前 `proxy.ts` 尚不承担认证态 SSR 刷新。本次在
`optimus-next` 内完成需要的宿主适配，不引入 `auth-next` 包。只在确需认证的路由执行
服务端用户查询，避免让所有公开页面等待 Auth API。

### 5. Web UI 边界

`@optimus/auth-ui` 提供可注入 SDK 实例或自行按 `apiBaseUrl/realmKey` 创建实例的
`AuthProvider`、`AuthPanel` 和 `useAuth`。它接收 SSR 的 `initialState/initialConfig`，
按公开 methods 显示 Google 按钮和密码表单；不可用、无方式、网络错误均有可恢复状态。
Google 按钮遵循官方网页品牌规范。表单只使用公开 Policy，不显示尚未有真实发送链路的
邮箱验证码入口。项目可通过 SDK 自定义界面，UI 不决定业务页面、账号合并或最终导航。

## Risks / Trade-offs

- [Realm 配置暂不可用] → UI 显示可恢复错误，不回退到硬编码 Google 按钮或环境变量。
- [Google 配置表面启用但不可登录] → 公开 methods 至少验证静态配置与凭据引用；
  begin 再次执行绑定／状态校验，真实 Google E2E 验证回调、Cookie 和撤销。
- [SSR 读取到过期 Cookie] → 在宿主可写响应头的入口刷新并透传 `Set-Cookie`；
  Server Component 不静默刷新。对有效、过期、撤销 Cookie 各做首屏验收。
- [用户资料跨请求泄漏] → 服务端客户端按请求创建，用户数据 `no-store`，禁止 ISR/CDN 缓存
  认证页或携带 `Set-Cookie` 的响应。
- [跨标签刷新／退出竞态] → 单实例刷新 single-flight，广播失效后重新核实；事件不携带 token，
  网络故障不触发错误的 `SIGNED_OUT`。
- [旧调用仍存在于示例] → 全仓扫描与浏览器 E2E 阻止已删除端点重新出现。
- [存量外部身份变成新用户] → Google 使用自己的 issuer/subject；账号迁移／绑定单独设计，
  不用 email 猜测合并。

## Migration Plan

**迁移决策与结果（2026-09-27）：**曾存在 SQLite `synchronize:true` 与 MySQL/PostgreSQL 显式 migration 双轨。按用户决定先完成 Auth 逻辑，再将四服务的历史 baseline、Auth 增量迁移冻结为 TypeORM QueryRunner 定义，并增加可移植的 `method_kind` 增量迁移；SQLite 的正常服务路径现在也需显式 `migration:run`。四服务 SQLite/MySQL 空库迁移与现有 SQLite 数据库备份副本升级已验证。PostgreSQL 迁移类能执行，但主服务 CLI 仍被既有 `OperationLogEntity.createDate` 的 `datetime` 类型阻断；此限制不属于本次 Auth 字段迁移。

1. 增加 Google 直接配置、`methodKind`、唯一的公开 Realm 配置和平台 session 查询。
2. 建立独立 Auth SDK 及浏览器／请求级服务端构造方式，调用方直接迁移并删除 client-sdk 的旧 Auth 面。
3. 让 `auth-ui` 依赖 Auth SDK，Portal 改用动态配置、Google 和密码入口；
   移除旧端点与 Provider 环境变量开关。
4. 在 Portal 的相关页面／布局接入请求级 SSR 初始状态和宿主 Cookie 刷新；
   验证首屏、hydration、跨标签状态与登录失效。
5. 使用真实 Google E2E、内置密码回归和仓库检查验收，再讨论历史 Connection 的迁移。

## References for implementation

- Google 授权码与 ID Token 验证：<https://developers.google.com/identity/openid-connect/openid-connect>
- React SSR 状态快照：<https://react.dev/reference/react/useSyncExternalStore>
- Next Server Component 的 Cookie 读写边界：<https://nextjs.org/docs/app/api-reference/functions/cookies>
- Supabase Auth 的事件订阅和请求级 SSR 客户端可作为接口设计参考；平台仍使用自己的
  HttpOnly Cookie：<https://supabase.com/docs/reference/javascript/auth-onauthstatechange>、
  <https://supabase.com/docs/guides/auth/server-side/creating-a-client>

## 2026-09-25 调用方审计基线

旧 `/client-user/login|register|refresh` 已不在 optimus-api Controller、权限基线或当前 Auth 文档中作为
可用接口出现。尚未迁移的消费端债务全部归本 change，不由 API 恢复兼容入口：

- `packages/auth-ui/src/LoginModal.tsx`：默认登录 URL。
- `packages/optimus-next/src/components/auth/AuthProvider.tsx`：旧用户名密码登录与注册。
- `packages/optimus-next/src/services/ApiService.ts`：旧登录/注册 service facade。
- `packages/optimus-next/src/lib/universal-api.ts`：旧登录/注册/刷新 facade。
- `packages/optimus-next/src/components/docs/api/sampleData.ts`：旧 API 示例数据。
- `packages/optimus-next/src/components/docs/search/sampleData.ts`：旧搜索文案。
- `packages/optimus-next/src/app/docs/api/auth/page.tsx`：旧 Auth API 页面。

在本变更完成前，Portal 的本地用户名密码登录／注册不得被描述为已交付能力。
`scripts/check-legacy-client-auth-references.mjs` 将上述文件作为有界债务清单，并阻止旧端点
扩散回 API 或其他调用方。历史 Auth0/Supabase 实验链路属于已实现事实，不能充当新 Google
直接接入的验收证据。
