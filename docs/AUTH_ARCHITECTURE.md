# C 端认证架构

## 目标与边界

平台是认证 Broker：供应商证明本次认证主体，平台拥有业务账号、身份归属和业务 Session。业务外键只引用稳定的 `ClientUser.userId` UUID，不引用供应商账号 ID。

| 模块 | 负责 |
| --- | --- |
| 供应商插件/Driver | 接入字段、供应商范围、探测和方法目录、认证交互、供应商证明核验 |
| 平台控制面 | 权限、Credential 隔离、Integration/Connection、本地开关、Realm 发布与排序 |
| Runtime | 固定认证上下文、一次性事务、并发/重放保护、证明准入 |
| RCAM 与身份目录 | Domain 内稳定归属、可信别名、补证和冲突 |
| 平台 Session | HttpOnly Cookie、刷新/退出、撤销和账号安全状态检查 |
| Auth SDK / UI | 公开配置、精确路径调用、可信用户查询和订阅；默认与本地自定义展示 |

管理员认证与 C 端认证共用同一条统一认证链与同一协议栈；隔离不靠分支代码，靠数据表达——Realm 持 `applicationKey` 标量归属应用（内置 `client-app` / `admin-app` 为数据行，非类型），方式只经发布记录关联应用，完成出口由应用行的 `completionPolicyRef` 车道决定。核心目前仍部署在 `optimus-api`；Better Auth 是独立的供应商微服务，不是已经迁出的平台 Auth Core。

## 设计哲学

六条规则统摄全篇；任何一层越界即为 bug 或设计违规。

1. **平台是 Broker，不是 IdP**——供应商证明「这次认证的是谁」，平台拥有业务账号、身份归属与会话。企业的密码永远到不了我们这里。
2. **每层只做一格的事**——应用不识协议、SDK 不识策略、编排层不识 IdP 方言、插件不识应用。依赖单向向下，反向一律禁止。
3. **注册与消费分离**——供应商配置只负责「这个 IdP 在哪、凭据是什么」；「谁能用、什么策略」是消费侧的事。一处配置、多处消费，凭据零重复。
4. **应用是数据，不是分支**——新增应用 = 管理员插入一行数据，不是代码里的枚举扩展或 if 分支。行为差异来自行内的能力引用，不来自类型判断。
5. **不可信输入，快照基线**——事务创建时冻结 {域, 配置指纹, 绑定版本}，完成时两处全量比对；浏览器回调能篡改一切，所以域、配置、归属都以事务内服务端记录为准。一次性消费，终态不可逆。
6. **安全边界用数据表达**——管理端与 C 端的隔离不靠「小心调用」，靠 fail-closed 的归属判定：不属于本应用事务的方式，物理上无法为它建立会话。

## 分层架构与依赖关系

依赖单向向下：上方是消费方，下方是被依赖的能力方；下层不得反向依赖上层。每层只做自己一格的事——应用不识协议、SDK 不识策略、编排层不识 IdP 方言、插件不识应用。

```mermaid
flowchart TD
    subgraph L2["应用层（L2 · 消费方）"]
        Site["mosaic-site / portal（内置前端）"]
        Biz["业务应用（Mosaic 使用者）<br>SDK 消费 · 零身份配置"]
        Admin["mosaic-admin（管理员侧消费 + 控制面驾驶室）"]
    end
    subgraph SDK["SDK 层"]
        AuthUI["auth-ui 登录面板组件"]
        AuthSDK["auth-sdk 前端客户端"]
        ServerSDK["server-sdk 服务身份 / 登录态自省"]
    end
    subgraph Core["编排层（Core client-auth）"]
        Chain["统一认证链<br>事务 / begin / callback / complete"]
        Control["控制面 API<br>来源 / 方式 / 应用注册与发布 · 审计"]
        Store["三实体存储<br>来源 · 方式 · 应用"]
    end
    subgraph Providers["供应商实现层"]
        Registry["OnboardingRegistry + adapters"]
        Drivers["Drivers（generic-oidc / local-password / feishu …）"]
    end
    subgraph Contract["契约层（纯类型）"]
        Pkg["@mosaic-base/auth-provider-contract"]
    end

    L2 -->|"只经 SDK 组合面板与会话<br>不识 IdP 协议"| SDK
    SDK -->|"HTTP 调统一链公开端点 + 控制面端点"| Core
    Core -->|"按 driverKey 取 driver 执行<br>启动时经 registry 注册"| Providers
    Providers -->|"implements<br>（MF loader 为部署期逃生门）"| Contract
```

- 当前物理形态：编排层与供应商实现均内嵌在 `optimus-api`；SDK/契约已是独立包。`identity-source-method-application` 变更（P3a）把编排层与供应商实现迁为 `@mosaic-base/auth` + `auth-providers` 两包，层序与依赖方向不变，只是包边界落地。
- 应用层与 SDK 层是消费面，对外形状在变更高内承诺稳定；改动面集中在编排层与 Admin 界面。

## 配置与数据关系

```mermaid
flowchart TD
    Catalog[部署代码与能力目录] --> Integration[供应商来源 Integration<br>纯注册：协议配置 + 凭据]
    Integration --> Directory[适配器方法目录]
    Directory --> Connection[登录方式 Connection<br>消费句柄：策略承载层]
    Connection --> Binding[发布记录 Binding<br>方式 × 应用入口 Realm]
    Realm[应用入口 Realm<br>持 applicationKey 标量] --> Binding
    Realm --> App[应用 Application<br>能力引用：会话签发 + 完成策略]
    Realm --> Domain[身份目录 Identity Domain]
    Domain --> Account[平台 ClientUser UUID]
    Account --> External[ExternalIdentity：路径内主体]
    Account --> Canonical[CanonicalIdentity：受信锚点]
    Account --> Identifier[AccountIdentifier：正式别名]
    Account --> Session[平台业务 Session]
```

- Realm 决定应用公开哪些路径；Domain 决定邮箱、手机号、用户名的唯一归属范围。名称和规则由管理员定义，没有地域预设。
- Integration 表示真实供应商实例，只承载「这个 IdP 在哪、凭据是什么」；Connection 是消费句柄，承载 loginDomains / ssoEnforced 等消费策略。同一实例可派生多种方式，同一品牌可来自多个实例；派生方式 credentialRef 置空时回落来源行。
- 应用（Application）是数据行：内置 `client-app` / `admin-app` 之外，新增应用 = 受授权管理员插入一行（`sessionIssuerRef` / `completionPolicyRef` 引用注册表能力），不需要代码分支。Realm 以标量 `applicationKey` 归属应用；方式不持应用标量，方式对应用的关联只经发布记录。
- Binding 即「方式 × 应用入口」发布记录，决定方式在哪个 Realm 公开及展示设置。新发现不自动发布，未发布不进入该 Realm 的 `public-config`；统一链关卡③按发布集合判定方式可为哪个应用的事务服务。
- ExternalIdentity 固定路径、issuer、subject；CanonicalIdentity 保存准入锚点；AccountIdentifier 保存已证明、当前可用于查找的别名。

唯一键与冲突见 [账号标识模型](AUTH_ACCOUNT_IDENTIFIER_MODEL.md)、[RCAM](AUTH_RCAM_MODEL.md)、[多次登录流程](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md)。共享或隔离 Domain 见 [配置示例](AUTH_REALM_DOMAIN_EXAMPLES.md)。

## 接入、探测与发布

后台流程为 **认证来源 → 登录方式 → 应用发布**。插件拥有供应商字段、缺项说明和官方后台链接，平台消费安全结果。普通接入不要求管理 OAuth，也不在平台重复配置 Supabase/Auth0 上游第三方应用。

Probe 读取公开设置或协议元数据，不发起登录，不创建用户/Session；报告范围、时间、配置版本和未知项。目录 ready 不证明所有方法可用，公开开关不证明回调、邮件或短信能实际完成。

发布依据部署支持、配置检查、本地许可、明确禁用证据和 Realm Binding。试登录是可选开发验收，不是发布前提。默认探测失败不单独撤销独立有效的 Runtime；严格新鲜度策略需显式配置。

| 管控动作 | 新登录 | 既有会话 |
| --- | --- | --- |
| 暂停来源/方式或取消发布 | 对应范围拒绝 | 保留，仍受会话/账号安全策略约束 |
| 停用并结束已有会话 | 对应范围拒绝 | 按撤销版本/状态失效 |
| 删除无用户消费的来源 | 清理本地配置及独占依赖 | 存在身份、锚点或会话依赖时拒绝 |

名称与排序不改变身份归属。已使用的来源不能借编辑 issuer/实例范围重新解释为另一个来源；更换来源需新实例与明确关联。

## 三种登录模式

公开方式使用 `mode: form | redirect | custom-ui`，返回 `name/slug/icon`、可选 `logo` 与精确 `connectionKey`。slug/Logo 用于展示，不授予身份信任。

```mermaid
flowchart TD
    Config[Realm public-config] --> Method[精确 connectionKey]
    Method --> Begin[begin：固定来源/Domain/版本/nonce]
    Begin --> Mode{mode}
    Mode -->|redirect| Redirect[供应商跳转与服务端回调]
    Mode -->|form| Form[适配器表单与 actions]
    Mode -->|custom-ui| Custom[本地注册组件]
    Form --> Proof[服务端认证与证明核验]
    Custom --> Proof
    Redirect --> Proof
    Proof --> Admission[部署能力与 Domain 准入]
    Admission --> RCAM[账号归属/补证/冲突]
    RCAM --> Session[平台 Session]
    Session --> SDK[查询可信用户并通知]
```

form 字段、规则、动作与步骤由适配器提供；Challenge 是可选工具，不是第四种模式。custom-ui 自主管理内容，通过事务 bridge 交接票据，没有统一 `useAuthFlow`。前端 success、用户声明和进度 confirmed 都不能创建会话。

标准 OIDC 采用固定 issuer、PKCE/state/nonce 与签名核验；远程凭据证明按部署信任和独立签名准入，不要求所有 IdP 实现平台私有流程。

接口与安全生命周期见 [三模式协议](AUTH_LOGIN_MODES_DESIGN.md)、[FormSchema](history/auth/designs/AUTH_FORM_SCHEMA_REQUIREMENTS.md)、[插件协议](AUTH_PROVIDER_EXTENSION_PROTOCOL.md)。

## 统一链事务状态机

统一认证链是一台五步状态机。持久化状态只有两样：事务审计行（`op_auth_transaction`，状态四值）与事务 context（存认证状态后端，DB 原子或 Redis）；会话在终态才签发。

```mermaid
stateDiagram-v2
    [*] --> Pending: begin 成功<br>（先校验后写状态，三键落库失败全回滚）
    Pending --> Pending: challenge 轮询<br>（同款四点校验；confirmed ≠ 已认证）
    Pending --> Expired: TTL 到期未消费
    Pending --> Consumed: complete 成功<br>（原子 consumeTransaction，防重放）
    Pending --> Failed: 任一关卡校验失败
    Consumed --> ClientSession: C 端出口<br>resolveOrCreate + issueFor
    Consumed --> AdminTicket: 管理端出口<br>预绑定命中 → 一次性票据 → BFF 换会话
    Consumed --> PendingLink: 身份可绑定<br>（≤300s 寄存，等旧账号确认）
    Consumed --> VerificationRequired: 需补证（OTP 等）
    Expired --> [*]
    Failed --> [*]
    ClientSession --> [*]
    AdminTicket --> [*]
```

**完成时的关卡序列**（顺序即安全语义）：

1. 原子消费事务（重放直接拒绝）→ 时效检查；
2. 来源可用性：realm/connection 仍 enabled、driverKey 未变；
3. 应用归属（关卡③）：事务 `applicationKey` ∈ 方式已发布应用集合（存在方式 × 应用入口发布记录），且 `realm.applicationKey === 事务 applicationKey`（realm 漂移检查），identityDomainId 一致——归属在 begin 时由服务端数据冻结，回调请求无法声明应用；
4. 快照基线比对：configFingerprint 与 binding.sessionVersion 必须与 begin 时的冻结值一致。指纹只哈希协议键白名单（issuer/clientId/redirectUri 等）——协议配置变更使在途事务作废，纯策略变更（loginDomains/ssoEnforced）不误伤在途事务；driver 执行完毕后再全量复查一遍；
5. 协议验证由 driver 完成（OIDC 验 state/nonce/PKCE/签名），输出经净化校验（无敏感字段、connectionId 匹配、contact proof 60s 时间窗 + driver 证据能力）。

**三条不变量**：事务一次性消费、终态不可逆；begin 冻结基线、complete 两处比对；完成出口只看事务记录的应用归属——由该应用行的 `completionPolicyRef` 车道分发（C 端 `client-jit` 出会话、管理端 `admin-prebind` 出一次性票据），无按 key 值的代码分支，浏览器全程无法伪造。

接口实现见 `packages/optimus-api/src/system/client-auth/providers/auth-provider-runtime.service.ts` 的 `start()` / `challengeStatus()` / `completeTransaction()`。

## SDK、UI 与 SSR

依赖方向为 `auth-ui → auth-sdk → 平台 Auth API`；业务 `client-sdk` 不承担认证。SDK 使用注入 transport，不依赖 React、DOM 或供应商 SDK。明确路径不可用时返回错误，不把凭据或回调转给另一供应商。

`onAuthStateChange` 通知初始化、登录、退出、刷新和用户更新。跨标签只传播失效通知，再查询 Session；网络失败与未登录分开。SSR 每请求创建客户端、隔离 Cookie、使用 no-store；可写响应边界负责透传刷新 Cookie。

默认 UI 为顶部输入 Tab、中间 form/custom 内容、底部跳转图标。Logo 按应用覆盖、适配器图片、标准 slug、本地图标和通用图标解析。组件来自部署代码注册表，不执行供应商 JSON 指向的代码。详见 [UI 定制](AUTH_UI_PRESENTATION.md)、[SDK 用法](../packages/auth-sdk/README.md)。当前没有 auth-next/auth-native 和 Native token 交付。

## 当前供应商能力

| 来源 | 当前实现 | 使用条件/边界 |
| --- | --- | --- |
| 平台内置凭据 | 原生用户名/密码策略与平台账号 | 公开 Policy 决定入口；预留手机号结构不等于原生短信登录 |
| Auth0 / 标准 OIDC | 既有应用托管认证、准确配置的受信路径 | 协议探测不枚举全部内部 Connection；上游应用在供应商后台配置 |
| Supabase | 已配置跳转第三方、邮箱密码、手机 OTP | 项目 URL 与公共 Key；投递/第三方配置由上游维护；匿名 Runtime 未实现 |
| Better Auth | 独立服务、常用方式目录、后台设置、精确 OIDC | SMTP/SMS/第三方应用需配置；方式就绪与项目发布分开 |
| 企业 OIDC（租户 SSO） | 标准 OIDC 直连企业 IdP：邮箱域名路由发现（identifier-first）、租户级强制 SSO、JIT 开户与声明域名邮箱采信 | 精确域名匹配、发现限流防枚举、enforced 有防锁死护栏；SAML/SCIM 为明确延期的未来立项。见[租户 SSO 域名路由](AUTH_TENANT_SSO.md) |
| 管理端 SSO | 管理后台经企业身份源登录：预绑定 issuer+subject、不自动注册、一次性票据换会话 | 与 C 端同一条统一链，隔离由数据表达（Realm `applicationKey` + 发布记录 + `admin-prebind` 完成车道）；管理端对话框已放开 OIDC 类供应商，标准 OIDC 与飞书均可界面接入。见[管理端 SSO](AUTH_ADMIN_SSO.md) |
| 第三方扩展 | 部署登记的 Config/Inspection/Runtime 与组件 | 真实执行和证明能力必须准入，目录自声明不能扩大信任 |

Google 等由供应商目录提供，后台不提供直连来源。Better Auth 的 24 种目录项与条件见 [管理指南](AUTH_BETTER_AUTH_MANAGEMENT.md)，Supabase 手机流程见 [OTP 指南](AUTH_SUPABASE_PHONE_OTP.md)。

## 验收与剩余工作

Fixture、真实本地服务、真实云授权分别记录。二维码/设备确认可扩展，但没有实际扫码供应商；云社交、投递和跨供应商证明对照按各自条件验收，不能由目录开关推断完成。

结构由各服务统一 TypeORM 迁移维护。默认单实例采用持久化SQLite文件与数据库原子认证状态，普通缓存使用memory。Redis是可选后端；生产认证状态要求原子语义、明确故障和独立密钥边界，配置见[缓存与认证状态](CACHE.md)。readiness分别报告实际数据库持久化、原子状态和实例限制，条件满足不代替部署、HTTPS、持久化或供应商验收。Auth Core 独立部署、原生 SMS、PostgreSQL 运行时适配等仍在 [待办索引](../TASKS.md)。

[验收指南](AUTH_ACCEPTANCE.md) 提供可复用入口，日期、失败原因与影响在 [历史区](history/README.md)。正式约定见 [OpenSpec 主规范](../openspec/specs)，实现与相关导出类型/源码核对。
