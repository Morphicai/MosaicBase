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

管理员认证与 C 端认证分开。C 端核心目前仍部署在 `optimus-api`；Better Auth 是独立的供应商微服务，不是已经迁出的平台 Auth Core。

## 配置与数据关系

```mermaid
flowchart TD
    Catalog[部署代码与能力目录] --> Integration[供应商实例 Integration]
    Integration --> Directory[适配器方法目录]
    Directory --> Connection[执行路径 Connection]
    Connection --> Binding[Realm Binding：发布/名称/排序]
    Realm[项目 Realm] --> Binding
    Realm --> Domain[身份目录 Identity Domain]
    Domain --> Account[平台 ClientUser UUID]
    Account --> External[ExternalIdentity：路径内主体]
    Account --> Canonical[CanonicalIdentity：受信锚点]
    Account --> Identifier[AccountIdentifier：正式别名]
    Account --> Session[平台业务 Session]
```

- Realm 决定项目公开哪些路径；Domain 决定邮箱、手机号、用户名的唯一归属范围。名称和规则由管理员定义，没有地域预设。
- Integration 表示真实供应商实例，共享连接配置与凭据引用；Connection 是具体执行路径。同一实例可有多种方式，同一品牌可来自多个实例。
- Binding 决定项目是否公开路径及展示设置。新发现不自动发布，未发布不进入该项目的 `public-config`。
- ExternalIdentity 固定路径、issuer、subject；CanonicalIdentity 保存准入锚点；AccountIdentifier 保存已证明、当前可用于查找的别名。

唯一键与冲突见 [账号标识模型](AUTH_ACCOUNT_IDENTIFIER_MODEL.md)、[RCAM](AUTH_RCAM_MODEL.md)、[多次登录流程](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md)。共享或隔离 Domain 见 [配置示例](AUTH_REALM_DOMAIN_EXAMPLES.md)。

## 接入、探测与发布

后台流程为 **认证来源 → 登录方式 → 项目发布**。插件拥有供应商字段、缺项说明和官方后台链接，平台消费安全结果。普通接入不要求管理 OAuth，也不在平台重复配置 Supabase/Auth0 上游第三方应用。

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

接口与安全生命周期见 [三模式协议](AUTH_LOGIN_MODES_DESIGN.md)、[FormSchema](AUTH_FORM_SCHEMA_REQUIREMENTS.md)、[插件协议](AUTH_PROVIDER_EXTENSION_PROTOCOL.md)。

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
| 第三方扩展 | 部署登记的 Config/Inspection/Runtime 与组件 | 真实执行和证明能力必须准入，目录自声明不能扩大信任 |

Google 等由供应商目录提供，后台不提供直连来源。Better Auth 的 24 种目录项与条件见 [管理指南](AUTH_BETTER_AUTH_MANAGEMENT.md)，Supabase 手机流程见 [OTP 指南](AUTH_SUPABASE_PHONE_OTP.md)。

## 验收与剩余工作

Fixture、真实本地服务、真实云授权分别记录。二维码/设备确认可扩展，但没有实际扫码供应商；云社交、投递和跨供应商证明对照按各自条件验收，不能由目录开关推断完成。

结构由各服务统一 TypeORM 迁移维护。默认单实例采用持久化SQLite文件与数据库原子认证状态，普通缓存使用memory。Redis是可选后端；生产认证状态要求原子语义、明确故障和独立密钥边界，配置见[缓存与认证状态](CACHE.md)。readiness分别报告实际数据库持久化、原子状态和实例限制，条件满足不代替部署、HTTPS、持久化或供应商验收。Auth Core 独立部署、原生 SMS、PostgreSQL 运行时适配等仍在 [待办索引](../TASKS.md)。

[验收指南](AUTH_ACCEPTANCE.md) 提供可复用入口，日期、失败原因与影响在 [历史区](history/README.md)。正式约定见 [OpenSpec 主规范](../openspec/specs)，实现与相关导出类型/源码核对。
