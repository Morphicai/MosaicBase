> 当前登录接入方式仅为 **form / redirect / custom-ui**；适配器拥有交互，平台拥有账号与会话。详见 [最新技术方案](AUTH_LOGIN_MODES_DESIGN.md)。下方历史演进记录中的旧交互名不再是当前接口。

# C 端身份架构

> 当前实现说明，最后更新：2026-10-02。先阅读一页式的
> [C 端认证架构图](AUTH_ARCHITECTURE.html)，再按需查阅本文；平台总体拓扑见
> [`ARCHITECTURE.md`](../ARCHITECTURE.md) 与 [平台总架构图](ARCHITECTURE.html)。
> 下一阶段的多供应商与多登录方式目标见[设计文档](AUTH_MULTI_PROVIDER_DESIGN.md)；
> 邮箱／手机号唯一性的目标数据关系见[账号标识技术设计](AUTH_ACCOUNT_IDENTIFIER_MODEL.md)。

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
| Connection | 一个可启停、绑定、归档的可执行登录路径；同类可多供应商并存 |
| Driver | 已部署协议实现，例如 `generic-oidc`、`supabase-google`、`supabase-jwks`、`local-password` |
| Method Kind | 面向用户的 `google` / `password` / `federated`，与 Driver 分离；托管路径不冒充具体社交方式 |
| 内置密码 | `username-password` 是可选 Connection，不是强制默认能力 |
| Secret | `credentialRef` 指向 write-only Credential Store；浏览器、列表、审计都不回显明文 |
| 内部用户 | `ClientUser.userId` 是随机 UUID v4 字符串；外部身份以 `domain + connection + issuer + subject` 唯一映射 |
| 当前联系标识 | 已证明的邮箱／手机号和用户名由 `AuthAccountIdentifier` 按 Domain 唯一归属；待验证 claim 不参与登录查找 |
| 受保护资源 | C端路由显式声明可接受的 Realm、Domain 与最低认证强度；未声明时拒绝访问 |

管理员 Auth、管理员 SSO 与服务身份 token 是独立体系，不属于本文范围。

## 交付状态

- **已完成**：Auth API、Auth Console、每个 Realm 的 `public-config`、Google 后台流程、可选内置密码、独立 `@optimus/auth-sdk` 与 `@optimus/auth-ui`、Portal 登录和 Profile SSR；实例共享配置与项目发布已接通，实际来源验收见本文后续记录。
- **已完成**：客户端用户主键及 Auth 引用统一为 UUID v4，历史客户端测试账号已显式清理重建；不提供旧数字 ID 映射。停用、归档、恢复和 session 撤销均已验证。账号标识由 Auth 按 Domain 唯一归属。
- **已完成的归属链路**：Domain 级当前别名唯一约束、经审核来源的邮箱／手机号候选判定、五分钟 `link_required` 旧账号重认证事务、绑定／解绑／换绑／争议审计及 Realm/Domain 资源策略。默认 Domain 仅信任直连 Google 的合格邮箱证明，不默认开放跨 Provider 同邮箱自动关联；未验证邮箱的新身份默认待补验证。
- **投递就绪**：邮件可通过显式 SMTP 配置发送验证码与变更通知；未配置时 fail-closed。原生短信 Sender 尚未安装，原生手机联系方式变更保持未就绪；Supabase 手机号登录已通过供应商 `/otp`、`/verify` 接通，由供应商配置短信投递。当前登录会话仍按单因素处理；敏感资源可要求强度 2 并拒绝访问。
- **登录方式范围**：当前内置密码的公开 Policy 只发布用户名，邮箱与手机号会被运行时就绪检查过滤；已实现的邮箱／手机号标识绑定不等于邮箱／手机号登录已开放。微信 Web／小程序和 Remote Provider 已注册服务端 Driver，当前验证为本地 HTTP fixture，尚无真实外部服务联调结论。
- **自建拓扑**：管理员可通过控制面创建 Identity Domain 和任意命名的 Realm，选择共享或独立账号目录；配置示例见[自建 Realm 与 Domain](AUTH_REALM_DOMAIN_EXAMPLES.md)。
- **已移除**：旧 client-user 登录、注册、刷新、退出端点及 Portal 旧消费；平台刷新和退出统一使用 `/auth/session/refresh|logout`。
- **浏览器验收**：本地 fixture 覆盖 Google 按钮显隐/跳转、密码登录与注册、跨标签退出、Profile 首份 HTML、过期与撤销 Cookie、空配置和服务故障。真实 Auth0 Google 回调及 UUID 重复登录已通过，资料页已显示 UUID；其它来源的 Google 不据此视为通过。
- **数据库迁移**：SQLite/MySQL 通过同一套 TypeORM 增量迁移维护。客户端 UUID 变更已在完整 19 个迁移、MySQL 临时库与当前 dev SQLite 验证；dev 数据清理和配置保留范围见 UUID 验收记录。PostgreSQL 主服务 CLI 仍被既有 Entity 的 `datetime` 类型阻断，本次没有其 UUID 迁移验收结论。
- **旧名称清理**：统一 TypeORM 迁移会移除 `legacy-client`、`legacy-client-users`、`legacy-local-password` 的空重复拓扑；若带有身份、会话、事务或自定义配置，迁移会停止并要求单独核对，不会自动合并用户或丢弃数据。运行时不再把这些旧 key 当作 `default-client`／`username-password` 的别名。
- **历史外部账号**：`legacy-external-accounts` 仅由历史迁移在旧外部账号表有记录时创建，为禁用的身份关系锚点；没有对应的登录 Driver，也不在运行时允许列表。后续清理迁移遇到旧身份引用会停止，须按备份副本逐条处理，不能删除迁移或直接清除身份记录。管理员新建 Connection 时必须选择当前部署已注册的 Driver。
- **真实供应商验收**：Auth0 Database OIDC 与 Supabase 邮箱密码 token exchange 已在独立测试 Realm 完成真实 Cookie、再次登录、刷新、退出和停用验收。Auth0 Google Social 已有 2026-10-01 的真实证据；本轮 Supabase Google 与 Auth0 托管通过 Probe、真实回调、发布及 Portal 会话，见[当前验收记录](AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md)。Microsoft 仍未覆盖。早期条件见[历史验收记录](../openspec/changes/auth-account-identifier-ownership/provider-acceptance-2026-09-29.md)。`pnpm check:legacy-client-auth` 目前为 0 个旧消费文件。
- **跨供应商证明范围**：直连 Google、受约束的 Auth0 Google Social 与 Supabase Google PKCE 已实现规范身份／可信邮箱输出。Auth0 Google 有历史真实证据，Supabase Google 在本轮完成真实回调；直连 Google 没有本轮外部验收结论。原 Supabase JWT 交换 Driver 仍只把邮箱放入展示资料，不能据此构造可信 `canonicalIdentity`／`verifiedEmail`。

## C 端入口

### Google：供应商路径与本次证明

管理员在 Auth Console 选择 Google，填写 OAuth Client ID、Client Secret 和平台固定 `/api/auth/callback` URL。Secret 只写入 Credential Store；C 端从 `GET /auth/realms/:realmKey/public-config` 读取可用 `google` 方式，再传 `connectionKey` 开始授权码 + PKCE。回调验证 state、nonce、签名、issuer、audience 与过期时间后按 `issuer + sub` 映射内部用户。直连路径保留但不是本轮新增方向；已配置的 Supabase Google 可直接由插件消费，并已通过真实授权回调和平台 Cookie 会话。

历史 Auth0/Supabase Connection 保留其数据与身份映射；Portal 不依赖它们的 SDK 或登录环境变量。管理员现在可把固定 `google-oauth2` 的 Auth0 Social Connection 显式配置成 Google 方式，该路径已有单独真实证据；普通 OIDC 或 Supabase JWT 不会自动被标成 Google。Supabase Google 使用独立 PKCE/本次 Google UserInfo 验证。

### 用户名密码：内置 Provider

用户名密码通过 username-password Connection 的 credential transaction 进入 local-password Driver，
再映射为 External Identity、ClientUser 与平台 Cookie。旧 client-user 登录、注册和刷新端点已删除；
注册属于 Auth Realm 的 Connection endpoint，刷新属于 Auth session endpoint。Auth SDK 已封装密码 begin/complete 两步；Auth UI 只按公开 Policy 显示允许的标识、密码长度及注册入口。

本地密码的认证事实不再写入业务用户表：`AuthAccountIdentifier` 保存当前已证明别名的规范化查找 HMAC 和 Domain 级唯一归属，
`AuthLocalCredential` 保存 bcrypt 等单向哈希及版本信息；`ClientUser` 只保留业务资料和生命周期。
新用户通过 `POST /auth/realms/:realmKey/connections/:connectionKey/register` 原子注册并立即建立
平台 Cookie；登录通过 begin → credential transaction → complete；响应不含密码、哈希或平台 token。

已登录用户可用 `POST /auth/identifiers/claims` 与 `POST /auth/identifiers/claims/:claimId/confirm`
申请并确认邮箱／手机号绑定。验证码和待验证摘要保留五分钟且只能消费一次；正式唯一键仅在证明成功后写入，展示值使用 AES-GCM 加密。`GET /auth/identifiers` 返回当前用户的脱敏别名；解绑／换绑要求新近账号认证与旧联系方式通知，归属争议由超管审查但不会自动转移。SMTP 未配置或原生 SMS Sender 未安装时对应平台联系方式操作拒绝执行。Supabase 手机号登录由供应商发送短信，通过配置检查和项目发布后可独立开放。

## 独立 SDK、UI 与 SSR

依赖方向为 `@optimus/auth-ui → @optimus/auth-sdk → 平台 Auth API`。`@optimus/client-sdk`
只保留文章、集合、i18n 等业务能力；项目可直接用 Auth SDK 自定义界面，或装 Auth UI 快速接入。
本次没有 `auth-next`、`auth-native` 包。Auth SDK 核心只接收显式 Realm 与请求传输，导入时
不读取浏览器全局变量；未来 React Native 可接另一种传输和安全存储，但原生登录仍需单独设计。

`GET /auth/realms/:realmKey/public-config` 是登录方式唯一公开事实源，只返回已绑定、启用、
非测试/非归档、Driver 和配置/试登录就绪的 `google`/`password`/`federated`。客户端传其中的 `connectionKey`；
后台 begin 再校验绑定与配置。`GET /auth/session` 以当前 Cookie 核实用户，匿名返回明确状态，
存储或网络故障返回错误，响应禁止共享缓存。SDK 方法使用 `{data,error}`，状态订阅发送
`INITIALIZED`、`SIGNED_IN`、`SIGNED_OUT`、`USER_UPDATED` 和 `SESSION_REFRESHED`；
跨标签仅广播“需要重新核实”，不广播 token 或用户资料。

`getConfig()` 的 `methods` 是当前 Realm 可用方式的公开清单，包含适配器提供的 name、slug、本地图标 key 和可选 logo。SDK 发起登录或注册时可传明确的 `connectionKey`；省略时优先选择符合请求的 Realm 默认路径，再按 `displayOrder` 与 `connectionKey` 选择可用方式。明确指定的方式不在公开清单中则返回 `method_unavailable`，不静默切到另一供应商。共享 Auth UI 把 form/custom-ui 放在顶部 Tab 和输入内容区域，把 redirect 放在底部纯图标区，独立保留各路径；custom-ui 需主动激活，适配器拥有内部步骤，平台负责事务取消和可信会话交接。所选路径失效时刷新清单并要求重新选择，不把凭据发往另一条路径。Auth0 Google 需明确标类、固定 Social Connection 与真实就绪配置；Supabase JWT 不会仅凭 metadata 或 `email_verified` 被标为新的 Google 方式。Logo、主题及组件展示约定见 [Auth UI 展示与定制](AUTH_UI_PRESENTATION.md)。

Portal `/auth` 与 `/profile` 的服务端渲染为每个请求新建只读 Auth 客户端，转发该请求 Cookie，
用 `no-store` 查询当前用户与登录方式，并将相同初始快照传入 React hydration。Next Proxy 在可写
响应边界核实并刷新过期 Cookie，透传平台 `Set-Cookie`；Server Component 不写 Cookie。
Profile 页以服务端已核实用户为授权前提，再查询统一 Profile View。匿名跳登录，服务故障显示
可恢复状态，不把 localStorage 缓存当作授权依据。

C 端 Header 的登录／注册弹窗与 `/auth` 页面渲染同一个 `AuthPanel`，共用 Realm 公开配置、
表单和 SDK 状态；弹窗只负责展示、关闭与返回当前页面。Google 回调沿用固定 `/auth/callback`
路径，并从同源 sessionStorage 中读取跳转前保存的站内路径。

## 多供应商组合边界

Runtime 可同时发布多条已就绪的同类或不同交互 Connection。直连 Google 使用受验证的原始 `iss + sub`；固定 Auth0 Google Social 路径可从经签名的 Auth0 `google-oauth2|...` subject 提取 Google 规范键，只有被 Domain Policy 接受的独立邮箱证明才参与候选归属。Supabase Google PKCE 独立核验本次 Google UserInfo、供应商用户及 Google subject 相关性，按 Domain 策略参与归属；本轮真实回调与会话通过，不据此宣称所有跨供应商关联组合已验收。Microsoft 未实现对应证明。完整目标与剩余能力见[多供应商设计](AUTH_MULTI_PROVIDER_DESIGN.md)。

## Connection 生命周期

```text
enabled → disabled → archived
archived → restored disabled → explicit enabled
```

- 全局停用 Connection 会阻断登录并撤销其活跃平台 session，同时保留各 Realm 管理员选定的 binding 状态；重新启用 Connection 不会擅自打开原本关闭的 Realm 绑定。
- 归档会关闭绑定并撤销会话；恢复后 Connection 和绑定都保持停用，需分别显式启用。
- 测试 Connection 与正式 Connection 分开显示，且不会成为默认登录入口。
- 连接不做日常硬删除，因为身份映射、事务、session 与审计都会引用它。

## 管理员操作

1. 在 Auth Console 的“接入供应商”选择 Google、Auth0、Supabase 或用户名密码。
2. 先生成 Plan，核对要创建的 Connection 与 Realm binding，再确认写入。
3. 既有 Auth0/Supabase Connection 可在正式列表点“编辑”：公开配置整体替换；Secret 留空即保留，填写新值即轮换同一 `credentialRef` 的版本。
4. 仅“维护与迁移”保留原始 Credential、Connection、Realm 工具，用于迁移与故障恢复。

编辑时按 Connection 的实际身份来源回填与保存：直连 Google 保持 Google issuer；Auth0 Google
Social 保持 Auth0 issuer、固定 `google-oauth2` 上游 Connection 和 `openid profile email` scope，
不会被编辑表单转换为直连 Google。OIDC 不在表单里的 discovery/JWKS/scope、Supabase 的签名算法
限制以及用户名密码 Policy 的验证门槛也保持原值。管理 API 拒绝通过编辑在直连 Google 与
Auth0 Google Social 之间切换来源；需要另一来源时新建 Connection。填写新 Secret 的编辑将
旧 Credential 停用、新版本写入和 Connection 引用版本更新放在同一 TypeORM 事务中；管理
响应与浏览器控制台日志都不输出 Secret 值。

Auth Console 的 Google 状态标为“本地配置就绪，待真实试登录”。Realm 拓扑与 Connection 列表
使用同一份就绪信息；Issuer/Secret/绑定通过本地检查并不证明 Google/Auth0 上游确实可登录。
后台编辑的页面操作、服务测试与隔离 SQLite API 保存／轮换／拒绝改来源记录见
[`packages/optimus-cli/ACCEPTANCE.md`](../packages/optimus-cli/ACCEPTANCE.md)。

## Profile 资料行为

Provider 展示资料会标准化并写入外部身份快照。首次外部登录只会补空 ClientUser.nickname 和 avatar；
后续登录刷新快照但不会覆盖用户手工资料。统一 Profile View 优先使用 ClientUser 展示资料，必要时
回退外部快照。外部 email/phone 在 Session 与 Profile 接口中携带来源与验证状态，不会写入 ClientUser 的 username、email、phone 列，
也不会触发自动账号合并。

资料页展示 `nickname` 并标为“昵称”；Google 等来源的显示名称不会自动成为平台 `username`。

`email` 返回纯邮箱值，`emailSource` 独立返回 `platform` / `provider` / `null`。资料页只展示
邮箱，不显示来源后缀；原有 `(Provider)` 仅为前端追加文字，已移除，数据层没有存储它。

## 用户标识

平台客户端用户使用 UUID v4，原生注册与第三方首次登录都通过 TypeORM 生成；业务资料、SDK、
JWT `sub`、ExternalIdentity、CanonicalIdentity、AccountIdentifier、审计和平台 Session 引用同一个
字符串。重复登录、刷新及经 RCAM 判定的跨来源关联保持该 UUID，不由邮箱、手机号或供应商 ID
生成。原生密码身份的 subject 为 `client-user:{UUID}`。UUID 防止顺序枚举，资源权限检查仍必须执行。

结构由 `ClientUserUuid1733460000000` 统一 TypeORM 迁移维护，SQLite/MySQL 共用同一个迁移类。
旧测试账号清理使用 `auth:reset-client-test-data`；它删除客户端账号、身份、凭据、别名、审计、会话
与认证事务，保留管理员、Realm/Domain、供应商实例、登录方式和平台供应商凭据。现有上游账号
重新登录会建立新的平台 UUID。已上线场景不适用此开发清理命令。

本次实际影响与 CLI、MySQL 和真实供应商验收见[UUID 验收记录](AUTH_USER_UUID_ACCEPTANCE_2026-10-01.md)。

## 部署与验证

- 本地：先运行各服务 `migration:run`，再以 SQLite + Memory Cache 验证单进程业务/Auth；Cache 中的一次性事务与撤销状态不跨进程共享。
- 标识查找密钥由 `readAccountIdentifierLookupKey()` 解析：显式配置优先；非生产环境未配置时，按现有 `CLIENT_USER_JWT_SECRET` 稳定派生 dev 密钥，因此当前 dev 密码验收不要求先补 `AUTH_IDENTIFIER_LOOKUP_KEY`。生产环境则必须显式配置独立的 32-byte base64 密钥。已有账号标识后更换查找密钥需配套重算摘要和复核唯一性。
- 生产：MySQL migration + 共享原子 Cache（通常 Redis）+ 独立 AUTH_SECRET_ENCRYPTION_KEY
  与 32-byte base64 AUTH_IDENTIFIER_LOOKUP_KEY。
- 存量库升级使用显式 TypeORM migration；历史 migration 使用冻结的表定义，不读取当前 Entity 元数据。上线前仍需在目标数据库的备份副本验收迁移。
- Provider 真实验收使用 `scripts/auth-provider-real-e2e.mjs`；E2E 凭据只在忽略的本地环境文件或 CI Secrets 中存在。
- 内置密码 Console + API 验收使用 `scripts/auth-local-password-e2e.mjs`；CI 矩阵覆盖 SQLite/Memory 和 MySQL/Redis。
- Agent 可通过 [`Optimus CLI`](../packages/optimus-cli/README.md) 在当前 dev 组合真实 API 调用；注册、跨进程 Cookie、正确／错误密码、重复用户名、刷新和退出已完成 CLI 实际验收，证据与数据影响见 [`ACCEPTANCE.md`](../packages/optimus-cli/ACCEPTANCE.md)。CLI 本身不接入 CI。

## 扩展

Provider Catalog 与 Contract 先在 monorepo 内维护。第一方/审核通过的 Driver 在部署期注册；
不允许控制台动态下载 npm 包。开发者私有协议可通过受服务身份保护的 `remote-provider` 返回
`VerifiedExternalIdentity`，但不能直接访问 Auth DB 或平台 session。

Provider 扩展协议、Runtime Driver、Management Adapter、Probe Adapter、Manifest 与第三方扩展流程见
[`AUTH_PROVIDER_EXTENSION_PROTOCOL.md`](AUTH_PROVIDER_EXTENSION_PROTOCOL.md)；可验收行为见
[`AUTH_PROVIDER_EXTENSION_SPEC.md`](AUTH_PROVIDER_EXTENSION_SPEC.md)。

当前实施与真实供应商检查记录见 [供应商消费验收](AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md)；此前管理授权证据保留在 [历史验收](AUTH_PROVIDER_EXTENSION_ACCEPTANCE_2026-10-01.md)。

已有固定 Integration 的 Google 登录路径可先导入为待配置记录，复用来源的配置与运行凭据。缺共享运行凭据时后台显示准确缺项，不能试登录或发布；补齐凭据不重建路径，配置检查通过后即可发布；真实试登录作为可选开发验收。独立 Google 路径的凭据要求保持原有约束。

### 供应商插件接入、探测与消费

当前默认流程已实现：平台按部署插件获取连接检查、逐方法状态、缺项/官方后台动作、检查时间/覆盖范围；插件负责供应商字段、配置规范化、公开端点检查和认证方法构造。原 OIDC/Supabase Google Runtime 作为插件内部执行能力复用，RCAM、业务 Session、本地开关和 Realm 发布仍由平台维护。

```mermaid
flowchart LR
    Admin[认证后台容器] --> Plugin[插件接入组件]
    Plugin --> Inspect[当前来源 inspection / inspect]
    Inspect --> Adapter[部署期供应商插件]
    Adapter --> Public[供应商公开设置 / OIDC / JWKS]
    Inspect --> Directory[统一方法目录]
    Directory --> Control[验证 / 本地启停 / 项目发布]
    SDK[平台 SDK 与 Auth UI] --> Runtime[固定路径与认证事务]
    Runtime --> Provider[插件内部认证实现]
    Provider --> RCAM[平台身份目录与 Session]
```

Supabase 使用项目地址及现有公共客户端 Key，支持现代 Publishable 与上游当前有效的 anon；拒绝 service_role/Secret/signing secret。公开 Probe 读取上游开关，不能证明 Google Secret、允许回调或全部邮箱流程。Auth0/OIDC 通过受控 Discovery/JWKS 检查协议能力，内部方法目录为部分/未知。自部署 Better Auth 额外提供当前运行方式目录与专用管理接口，精确路径核验本次签名方法/版本，不提升原始规范身份或邮箱信任。

来源详情为「登录方式 / 接入与检查 / 检查记录」。插件通过部署期 React 注册加载，与后台同一构建；连接字段和引导归插件，组件通知只触发服务端重读。当前不加载任意远程 JS，也不复制供应商管理后台。

默认模块和路由已移除管理 OAuth、上游设置编辑、自动 Key 创建、周期管理发现和旧 rediscover/manual plan 入口；可独立复用的 Management Adapter/设置校验代码仍保留为后续能力，历史验收记录保留。后续管理增强不会成为当前运行前提。

Probe 不发起用户登录、不创建业务账号/Session。发布只要求配置和 Runtime 准入；试登录不发业务 Cookie，是可选开发验收。已发布后的 C 端认证才建立业务 Session。探测失败保留历史事实，明确关闭证据阻止对应新登录，刷新时间或显示名称不改变 Runtime 指纹。

当前 Supabase 已通过真实 CLI 保存 Key、公开 Probe、原 Google 路径复用和试登录准备；首次真实浏览器返回原 Site URL；用户添加带 state 的回调白名单后，真实试登录、发布及共享 Auth UI/Portal 的 Session/刷新/退出/暂停已通过。Supabase Google 适配器支持固定 JWKS 的 RS256/ES256 与固定 Auth 服务验证的 HS256，保持独立本次 Google 证明检查。真实后台插件页、Native SDK/CLI、Better Auth 与 Auth0 托管路径的 Portal Session/刷新/退出已闭环。方案见 [开发方案](AUTH_PROVIDER_CONSUMPTION_PLAN.md)，证据及具体限制见 [验收记录](AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md)。

### 删除没有被用户消费的供应商来源

管理员可在来源详情点击「删除来源」。删除判断依据是当前来源是否关联用户身份、provider-account canonical 锚点或用户会话（含历史会话），不是是否已有登录配置。没有用户关系时，已有登录方式、项目绑定、归档路径及试登录/认证事务可随来源一并清理；Realm/Domain、用户和操作日志保留。

`DELETE /api/auth/onboarding/integrations/:key` 由现有超级管理员控制面保护，在同一 TypeORM 事务删除上述配置、接入 run/plan 和独占凭据所有版本；其他来源/路径共用的凭据保留。有用户关系则返回 409，使用暂停或撤销会话处理。删除只清理本地配置，不删除上游项目或 OAuth App；迟到同步/设置结果使用已有记录 UPDATE，不能重新插入已删除来源。实际验收见 [删除记录](AUTH_SOURCE_DELETION_ACCEPTANCE_2026-10-02.md)。


## 2026-09-30：Broker 联邦基础修订

- 运行最低 Node 22.12，镜像 Node 22.22.1；openid-client 6.8.8、oauth4webapi 3.8.8、jose 6.2.12 固定版本，锁文件在 Linux 生成新增条目，保留其它既有解析。
- OIDC 的随机数/PKCE/授权 URL、标准响应/声明处理和 JWT/JWKS 签名分别委托成熟库。Google 两个已记录 issuer 标识仅在固定 Google 路径下允许，非 Google 不开放这条例外。
- 一次性事务固定 Domain 和 Runtime 配置指纹，认证前后检查；来源变化/重放/错误证明不签平台 Cookie。
- Remote 仅处理必要凭据：/credentials/complete、供应商独立 RSA/JWKS、固定上下文/身份的 JWS、当前 service grant 与原子 jti 消费。/assert 与以 service token 充当用户证明的形状已移除。
- Runtime 在核验来源后构造内部 providerAccountIdentity；目录同时支持它与原始 Google canonicalIdentity，使用现有 CanonicalIdentity 表。固定实例/Domain namespace、subject 和冲突检查；没有按任意 issuer 放宽 Google 准入。
- [最终目标](AUTH_BROKER_FINAL_DESIGN.md) 和 [外部验收清单](AUTH_PROVIDER_ACCEPTANCE_PLAN.md) 区分方法管理、Better Auth 试点及真实 OAuth。基础 fixture 不代表真实供应商已验收。

## 后台配置入口

后台已统一为认证来源、项目登录和高级设置。三步向导完成来源选择、连接配置和方式发布；不提供 Google 直连来源，也不要求管理员试登录。显示名称单独存储，技术 key 自动生成并可复制。供应商表单、标准端点推导、能力目录和执行方式由部署期 Adapter 描述。凭据原子保存、只写入；导入方式不自动绑定/发布项目，同一路径可以复用到多个 Realm。详情与实际界限见 [配置方案](AUTH_ADMIN_CONFIGURATION_DESIGN.md) 和 [本轮验收](AUTH_ADMIN_CONFIGURATION_VERIFICATION_2026-10-01.md)。

项目登录表保留 summary 中全部可见标准路径，不按 `kind` 白名单隐藏；展示适配器返回的 name/icon/slug、配置检查和发布状态。有效按钮预览直接消费所选 Realm 的 `public-config`，与 SDK/C 端共用准入、名称和顺序；公开方法按 `displayOrder`、`connectionKey` 排序，发布及取消发布后重新读取。当前 dev 的 CLI + 浏览器闭环见 [项目发布验收](AUTH_PROJECT_PUBLICATION_ACCEPTANCE_2026-10-03.md)。

来源列表的发布状态使用平台 summary Binding，显示已发布项目数量和名称；已发布路径主操作改为“管理发布”。来源操作及方式检查/启停/结束会话收拢到权限受控菜单；接入向导合并重复的选择/发布步骤。发布弹窗逐项目显示状态，未修改不能重复保存，暂停路径仍可取消既有发布。管理员不再执行试登录验收，适配器能力目录和配置检查直接决定发布条件。界面边界见 [配置方案](AUTH_ADMIN_CONFIGURATION_DESIGN.md)。

## 本地交付闭环

Better Auth 已接入现有后台的供应商管理面板，支持 18 种第三方登录及邮箱密码、用户名密码、邮箱验证码、Magic Link、手机验证码、Passkey，共 24 种方式。供应商统一定义目录，适配器在固定 Driver/mode 范围消费动态方法；邮件/SMS 通道和特殊第三方参数在供应商面板配置。微服务加密保存并生效，Adapter 返回当前运行方式，平台独立导入/发布。当前 dev 复用原来源并设置默认托管入口，精确邮箱已完成 CLI 与真实 Portal 会话；SDK/API 默认选择已统一。真实 Google 为待配置/手工授权，受控 Google fixture 已验证真实库回调与签名。技术边界和证据见 [Better Auth 管理闭环](AUTH_BETTER_AUTH_MANAGEMENT.md)。

2026-10-04 Review 的三个代码缺口已修复：已部署 Driver 核验通用联系证明，平台按 Domain 策略归属；支持账号安全状态的来源以当前版本约束平台 Session；无密码账号通过近期证明建立密码并完成用户名登录。两个独立 issuer 的邮箱关联、密码重置后的会话/刷新失效与浏览器密码建立均已自动验证。真实云授权和邮件/SMS 投递继续单独验收。边界和证据见 [修复说明](AUTH_BETTER_AUTH_MANAGEMENT.md#review-缺口修复2026-10-04)。

联邦基础、方法管理与 Better Auth 独立试点均已同步主规范并归档。真实 dev 的后台配置、供应商托管 OIDC、原生登录、C端展示/回跳、会话刷新/退出和暂停/撤销已通过；Linux frozen 安装和实际供应商服务启动通过。运行来源、账号与数据影响见 [真实 dev 验收](AUTH_DEV_ACCEPTANCE_2026-10-01.md)。真实外部 Google/Auth0/Supabase OAuth 单独保留。

## 外部供应商后续验收

Auth0 托管数据库、Supabase JWT 身份交换与 Auth0 Google 实际授权均已通过当前 dev 的配置/验证/会话闭环。真实回调发现并修复了 Auth0 邮箱证明 issuer 尾斜杠不一致；重复归档验收发现并修复了旧 entity 覆盖撤销 epoch。证据、范围和其余社交授权条件见 [外部供应商记录](AUTH_EXTERNAL_PROVIDER_ACCEPTANCE_2026-10-01.md)。Google 的当前记录为 Auth0 开发密钥链路。

### 适配器描述与方法 ID（2026-10-02）

供应商适配器负责返回方法目录、`name/icon/slug`、公开描述和认证执行；`slug` 是跨供应商统一身份，`connectionKey` 是某个供应商实例路径的唯一 ID。平台不按 Google 等名称构造 C 端清单。平台生成稳定唯一 `connectionKey`，维护配置/凭据范围、启停和 Realm Binding。公开 API 与 SDK 只消费对应 Realm 已暴露且通过配置准入的描述；目标 SDK 通过 `begin({ connectionKey })` 精确选择，不转移到其它同名供应商。身份声明准入仍执行原安全规则，slug 和图标不授予额外邮箱或规范身份信任。

来源目录仅消费适配器的 `listed`：Supabase 默认显示上游已配置开启方式，托管 OIDC 由对应适配器声明入口；未配置项通过适配器官方链接引导。Apple/Microsoft 等跳转方式、邮箱密码和手机号短信 OTP 均有执行 Driver，可以检查后导入、发布；匿名用户方式尚无对应 Runtime。


## 认证方式的最终抽象（2026-10-02 review）

供应商适配器返回的是供应商能力目录，平台不把供应商 Driver 名称暴露给 SDK/UI。每个方式声明 `mode: form | redirect | custom-ui`；`form`/`challenge` 是可选描述工具，原生密码保留自己的 `credentialRequest` 策略。平台依据 `connectionKey` 选择方式，依据 `mode` 驱动界面。

管理后台展示适配器返回的 Google、Apple、Microsoft、GitHub、邮箱、手机号等方式，并直接消费适配器提供的 name/icon/slug。只有执行描述、配置检查和 Realm 发布通过的方式进入 C 端 API/SDK；管理员不需要试登录。当前 Google 和 Supabase 邮箱密码有真实登录证据；其他跳转型方式和 Supabase 手机号 OTP 已接通 Runtime，真实短信投递仍由开发者手工确认。

平台不应维护“Google 逻辑”“Supabase 逻辑”这类公开分支。供应商差异封装在适配器内部，平台只负责交互调度、事务安全、身份目录和业务会话。

### 最新后台边界（2026-10-03）

适配器返回 `slug/name/icon`：slug 表达跨供应商统一身份，name 用于展示，icon 使用本地图标 key。Google 直连不再出现在认证来源选择器，Google 通过 Auth0、Supabase、Better Auth 等适配器能力目录返回。后台不发起试登录，目录和配置检查作为发布依据；已有后台试登录接口仅保留给历史自动化验收代码，不属于管理流程。


## FormSchema 与输入型认证（2026-10-03）

```mermaid
sequenceDiagram
    participant UI as 默认或自定义 UI
    participant SDK as Auth SDK
    participant API as 平台 Auth API
    participant Adapter as 供应商适配器/Driver
    participant RCAM as 目录与平台 Session
    UI->>SDK: 选择 connectionKey，收集 schema 字段
    SDK->>API: begin(connectionKey, operation)
    API->>Adapter: 固定 Realm/Domain/配置，开始事务
    Adapter-->>API: form / challenge / redirect
    API-->>SDK: transactionId + 通用交互
    opt 二维码或设备确认
        SDK->>API: status(transactionId)
        API->>Adapter: getChallengeStatus(固定上下文)
        Adapter-->>SDK: 进度，无身份／Cookie
    end
    SDK->>API: complete(transactionId, values)
    API->>Adapter: 最终字段与身份证明校验
    alt 注册需要供应商确认
        Adapter-->>UI: verificationRequired，不建立 Session
    else 证明通过
        Adapter->>RCAM: VerifiedExternalIdentity
        RCAM-->>SDK: 平台 Cookie Session
        SDK-->>UI: 读取可信用户并通知状态变化
    end
```

公开方法包含适配器声明的 form、name/icon/slug 和精确 connectionKey。静态 form 用于首屏／SSR；事务 form 是本次提交的依据。平台校验安全结构、固定事务与重放，Driver 判断供应商规则，RCAM 决定平台账号；邮箱显示属性仍不能代替经过审查的 verifiedEmail 归属证明。

Supabase 密码 Driver 已完成 HTTP fixture 与用户已有账号手工登录。Supabase 手机号 OTP 使用 action form 实现发送／重发／验证，供应商 token 与手机号证明保留在服务端，统一经完成票据进入 RCAM 与平台 Session；同一供应商 subject 跨方式复用 userId。二维码与设备确认保留扩展点，未实现真实扫码供应商。证据与命令见 [FormSchema 需求及验收](AUTH_FORM_SCHEMA_REQUIREMENTS.md) 和 [手机号 OTP 设计与验收](AUTH_SUPABASE_PHONE_OTP.md)。


## 三种登录方式与可信交接（2026-10-03）

```mermaid
flowchart TD
    A[Realm 已发布方法 / 精确 Connection] --> B{mode}
    B -->|form| C[默认 Schema 与动作渲染]
    B -->|redirect| D[供应商托管页 / OIDC PKCE]
    B -->|custom-ui| E[本地注册的供应商组件]
    C --> F[服务端适配器验证]
    E --> F
    F --> G[绑定事务的短期完成票据]
    G --> H[来源重验与身份准入]
    D --> H
    H --> I[RCAM 平台账号]
    I --> J[平台 Session / SDK 状态通知]
```

组件内部步骤由供应商拥有；不存在统一 useAuthFlow。SDK 只负责 begin/invoke/finish/cancel 与可信 Session。正常密码 form 可直接 complete(values)，多步 form/custom-ui 通过完成票据交接；二维码保留为可选展示工具与后续供应商扩展，本轮未接入真实扫码登录。现有 Supabase 账号的真实手工登录证据已确认，不依赖 Admin Secret Key。无账号或来源数据清理。
