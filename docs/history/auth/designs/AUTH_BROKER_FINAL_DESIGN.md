# Optimus Auth：平台 Broker 与可插拔认证供应商

> 2026-09-30 评审修订；联邦基础、方法管理与 Better Auth 本地试点已实施；真实 dev 配置已闭环，外部授权仍按独立清单验收。
> 当前事实：[AUTH_ARCHITECTURE.md](../../../AUTH_ARCHITECTURE.md)。评审依据：[逐项核对](../records/AUTH_BROKER_REVIEW_RESPONSE_2026-09-30.md)、[Better Auth 调研](AUTH_BETTER_AUTH_RESEARCH.md)。
> [当前图](../../../../.birdview/auth-current-20260928.html) / [目标图](../../../../.birdview/auth-multi-provider-target.html)。本修订替代早先的“所有供应商统一使用私有 begin/ticket/complete + HS256”方案。
>
> Provider 可插拔协议：[AUTH_PROVIDER_EXTENSION_PROTOCOL.md](../../../AUTH_PROVIDER_EXTENSION_PROTOCOL.md)。

## 1. 目标与所有权

**平台拥有业务账号、账号归属和业务会话；供应商提供可核验的认证结果。交互式联邦认证优先采用标准 OIDC，管理发现和原生凭据验证由对应 Adapter 承担。**

- 业务表只引用稳定的 `ClientUser.userId`（随机 UUID v4 字符串）。Auth0、Supabase、Better Auth、直连 Google 和原生密码都不接管它。
- Realm 决定项目展示哪些登录路径；Identity Domain 决定账号与正式别名的归属范围。管理员自行创建、配置，没有地域预设。
- 同一种 Google 或密码允许多条 Connection 并存，各自启停、排序、发布；SDK 不限制只有一个。
- 平台继续使用自己的 Integration、Connection、ExternalIdentity、CanonicalIdentity、AccountIdentifier、Session。供应商内部 User/Account/Session 不进入公共类型或业务外键。
- 独立 `auth-sdk` 与 `auth-ui`，保持请求级 SSR、状态订阅和注入 transport；核心不假设浏览器。本期不创建 auth-next/auth-native。
- 首批新增社交登录只实施 Google。Microsoft 等可被发现和展示“不支持”，实现与验收另立变更。
- SQLite/MySQL 的结构由一份 TypeORM MigrationInterface/QueryRunner 维护，不增加自动建表或第二套迁移源。

## 2. 总体架构

```mermaid
flowchart TB
  Admin[管理后台] --> Control[Catalog / Integration / Connection / Realm Binding]
  Control --> Manage[Management Adapter：发现 / 检查 / 同步]
  Manage --> Snapshot[方法目录与检查快照]
  Snapshot --> Publish[统一新登录准入：开关 / Runtime 配置 / 明确禁用证据]
  UI[Auth UI 或自定义界面] --> SDK[平台 Auth SDK]
  SDK --> API[平台 begin / complete / Session API]
  API --> Publish
  API --> Runtime[固定路径与一次性事务]
  Runtime --> OIDC[OIDC RP：Code + PKCE / state / nonce / JWKS]
  OIDC --> IdP[Auth0 / Better Auth / Google / 其它标准 IdP]
  Runtime --> Vendor[供应商专用 Driver：Supabase 等实际支持的协议]
  Runtime --> Credential[原生密码 / 必要的远程凭据 Adapter]
  OIDC --> Admission[证明准入与身份规范化]
  Vendor --> Admission
  Credential --> Admission
  Admission --> RCAM[平台 RCAM：Domain 内归属 / 补证 / 冲突]
  RCAM --> User[稳定 ClientUser UUID]
  User --> Session[平台业务 Session]
```

管理 API 不成为每次登录的远程依赖。OIDC discovery 描述协议端点和签名能力，不会列出 Auth0 或 Supabase 内部启用了哪些 Google/邮箱方式；管理目录仍需要供应商 Adapter。

## 3. 配置和后台

```text
Catalog（部署期注册的代码能力）
  → Integration（真实实例 + 选定运行应用 + 共用配置 / Credential 引用）
    → 方法目录（上游方式、观察范围和时间；未导入也能看）
    → Connection（一条可执行、可核验的登录路径）
      → Realm Binding（项目发布、显示名称、排序、能力 Policy）
Realm → Identity Domain
```

直连 Google 和原生密码允许没有远端 Integration。相同 Tenant 下多个应用首批创建明确的 Integration，不先增加抽象 Registration 实体。实例的安全身份源和账号命名空间稳定；既有身份不能通过编辑 issuer/tenant/client 被重新解释成另一个来源，需新实例与显式关联。

后台以实例为入口，按方式展示四个独立状态：**上游开关、本地开关、检查结果、项目发布**。详细页提供权限范围、观察时间、配置版本和不可用原因。发布向导给出待完成动作，管理员不需阅读所有内部实体才能定位问题。

- 上游新增只进入目录，不自动发布。
- 明确、完整、匹配实例/应用/方法的禁用证据阻止对应新登录；部分目录未返回某项不等于删除。
- 无管理 API、缺权限或请求失败显示 unknown/stale，保留最近已知事实，不清身份和账号。
- 默认只读发现；在平台关闭方法不隐式改写供应商控制台。远端写配置是另外授权的能力。
- 首次发布不要求试登录；影响执行/信任的配置变化仍会使旧运行配置失效并要求重新检查。试登录结果仅作为可选验收记录。仅管理凭据轮换不使独立运行配置失效。
- 供应商只有不透明托管登录页时，发布“供应商登录”入口。不能把一个 hint 或历史 linked identities 列表当作“本次就是 Google”的证明。

## 4. Runtime、证明与信任

### 4.1 OIDC 为交互式认证首选

平台客户端 `begin/complete` 是 SDK 的平台 API；它不意味着外部供应商必须实现同名私有端点。

1. 平台建立事务，固定 Realm、Domain、Integration、Connection、预期方法和执行配置版本，并保存 state、nonce、PKCE verifier、固定回调/完成地址。
2. 浏览器跳到已配置 IdP 的 authorization endpoint；IdP 完成自身认证，回平台固定 callback，带标准 code/state。
3. 平台以服务端 RP 交换 code，使用成熟 OIDC/JOSE 库验证签名、允许算法、issuer、audience/azp、时间、nonce 和事务；UserInfo subject 必须与已验证 ID token 相同。
4. 按部署期审核规则形成统一身份。来源、应用、方法不可由浏览器补写；没有额外证明只接受供应商账号身份。
5. RCAM 决定归属，平台签发业务 Cookie。SDK/UI 和业务 Guard 不接收供应商 token。

供应商可复用自己的登录页、账号管理和内部 Cookie。Cookie 留在供应商 origin；平台不代理整套 Better Auth Handler，也不需要筛选其全部 Set-Cookie。上游 callback 由供应商实现，不新增平台 ticket 桥来重复 OAuth code 的职责。

### 4.2 必要的远程凭据扩展

原生密码仍可内联验证。无法通过托管 OIDC 满足的自定义凭据/挑战，才通过受审核的 Remote Adapter 扩展；不使用 OAuth password grant，不把所有供应商强迫成一套私有 OAuth。

远程服务调用继续复用服务目录、服务身份和 grant。用户证明另用供应商持有的独立非对称私钥，平台登记 issuer、受众和受限 JWKS 地址；服务身份 token 不能充当用户证明。JWS 直接包含白名单身份结果及服务器固定事务上下文，避免再设计一套分离身份摘要/自有 canonical JSON 的签名协议。

平台校验允许算法/kid、issuer、audience、有效期、nonce、一次性 jti、Domain/Integration/Connection/方法/指纹和当前授权。只在绑定的地址取公钥，拒绝 token 自带的任意 jku/x5u；轮换、缓存、失效和重放均需行为测试。管理发现权限不自动获得身份锚点/邮箱证明权限。

HS256 可用于既有内部服务身份；不作为新增第三方用户断言默认方案。非对称签名能隔离供应商签名私钥，但平台仍是业务 Session 权威，不能防止已被攻破的平台签发自身会话。

### 4.3 证明准入

可用、签名有效、可信关联是三个条件。Adapter 自声明、服务 grant、OIDC email_verified 都不自动获得跨供应商关联权限；准入按身份源与具体证据审核。标准 OIDC 证明供应商账号，不天然证明其后面的原始 Google/Microsoft。

本次认证时间使用可信 auth_time 或有证据的认证事件；iat 是 token 签发时间，不能据此伪造刚完成再认证。需要旧账号补证时执行相应 max_age/重新认证策略。外部 token 只在受控 Runtime 内处理，不进入统一身份对象、日志或公开响应。

## 5. 数据模型与多供应商身份归属

| 数据 | 唯一性与关联 |
|---|---|
| ClientUser | 随机 UUID v4 字符串 userId，稳定业务唯一主键 |
| Realm | 指向 Domain，绑定多条 Connection |
| Integration / Connection | 实例共用配置；每条 Connection 代表具体路径 |
| ExternalIdentity | `(Domain, Connection, issuer, subject) → userId`，保留精确路径；OIDC pairwise subject 的应用范围由不可重定义的运行应用关系固定 |
| CanonicalIdentity | `(Domain, 经审核的锚点命名空间, 稳定 subject) → userId`；复用现实体，按来源准入 |
| AccountIdentifier | `(Domain, kind, lookupDigest) → userId`；查询 HMAC 摘要和加密展示值；只有当前正式已验证别名占位 |
| Session | userId、Realm、Connection、sid、认证时间、有效期和撤销；仅依赖上游租约的路径额外保存租约引用/上限 |
| 方法/检查快照 | 方法键、能力、观察范围、配置指纹、检查时间和原因，与账号关系分开 |

### 5.1 锚点分类

| 来源 | 可以接受的键 | 不能推导的结论 |
|---|---|---|
| Google 原始身份 | 核验 Google issuer + sub，或经审核的本次上游 Google 证明 | 只凭供应商资料或历史 identities 列表不能生成 Google 锚点 |
| 供应商账号 | 固定 Integration + Domain 命名空间 + 经验证的账号 subject | 不是跨供应商的同一个 Google；pairwise sub 不能任意跨应用复用 |
| Microsoft（后续） | 当前 RP 的 issuer + sub；同租户跨应用可审核 tenant/object 锚点 tid + oid | tid+oid 不跨租户、不证明自然人；普通 email/UPN 不用于关联 |
| 联系方式 | 当前合格邮箱/手机号证明 + Domain Policy | 同字符串不代表已验证，也不证明自然人永久唯一 |

`optimus://provider/{integrationId}/{domainId}` 是平台内部锚点命名空间，**不是 OIDC issuer**。命名空间由平台固定，不能由客户端或任意供应商声明覆盖。基础实现以内部 providerAccountIdentity 保存平台构造的供应商锚点，原始 Google canonicalIdentity 仍单独核验，可同时落在现有锚点表。Runtime/目录检查固定来源与实例/Domain namespace；供应商结果不能自行填写该内部锚点。

### 5.2 归属顺序和边界

先查准确 ExternalIdentity，再查经过准入的稳定锚点，再按 Domain 策略使用合格联系方式形成候选。默认跨来源自动关联名单为空；管理员可以明确授权可信来源。新来源未满足自动关联条件时要求旧账号再认证，证据不足可进入 link_required。

- 已有准确映射优先，邮箱变化不重分配账号；新邮箱需重新验证才能成为正式别名。
- Google 与 Microsoft 的可信邮箱相同可以按 Domain 策略归到同一 ClientUser，Microsoft 普通 email 声明不够；可以由平台邮件验证获得联系证明。
- 未验证资料不占用正式邮箱/手机号，不因后来出现可信来源而获得该账号权限。
- 已有锚点或 email/phone 候选分别指向不同 userId 时拒绝或进入明确的双账号补证处理，不选择第一个、不静默合并业务数据。
- “微软先未验证、Google 后已验证、微软后来验证”按当前归属和正式别名重新判断。若已有两个独立业务账号，不能用后验同邮箱直接转移身份或业务记录。

我们的保证是 Domain 内正式别名唯一归属和稳定业务身份，**不是一个自然人只能有一个业务账号**。

## 6. Better Auth 独立供应商试点

保留独立 ESM 微服务 `@optimus/auth-provider-better-auth-service`；固定版本 Better Auth 与 OAuth Provider/JWT 插件，以标准 OIDC IdP 接入平台。它有自己的登录页面、认证账号、内部会话和账号关联流程；主服务只作为 RP。

首个试点先证明 Code/PKCE、JWKS、稳定 subject → RCAM → 平台 Session，以及错误 proof、归属拒绝和停用不能获得业务会话。默认托管入口显示 Better Auth；有本次精确方式证明和再认证保障后才能命名为独立 Google/密码路径，不以 hint 假装完成该能力。

- 不先实现跨 Integration+Domain scoped TypeORM Adapter、平台 ticket callback 桥或平台编排库内部 linking。
- Domain 是平台映射范围，不暗示供应商凭据库也按 Domain 隔离。需要凭据隔离时使用独立供应商实例/存储；共享实例在平台各 Domain 分别归属。
- 保留保守的库侧邮箱关联配置，同邮箱未关联由供应商安全补证或拒绝。平台不绕过其 unique email/链接限制，不把未经证明的失败页信息当作认证结果。
- 保留无需邮箱的原生用户名密码；Better Auth 的标准 User.email 不强迫平台所有用户填写邮箱。
- 优先核验官方数据库运行 Adapter 的 SQLite/MySQL 支持；运行查询不必经过 TypeORM，**结构仍仅由统一 TypeORM 迁移维护**。按固定 core/插件 schema 映射 op_ba_*，不并行运行 Better Auth migrate/synchronize。若官方映射不足，明确记录阻碍，再评估最小适配，不默认承诺零成本。
- OIDC 插件会增加 Client/授权/密钥等表，不能只建四张 core 表就称完成。确切字段和表名在试点设计中按固定源码核对。

这条路线保留供应商扩展目标，减少对 Better Auth 私有 API 的依赖。标准 OIDC 不自动提供其内部方法目录或 Google 原始 subject，分别作为管理/证明能力验收。

## 7. 检查健康与登录可用性

默认准入为：Realm/Domain 有效 + 本地实例/Connection/Binding 开放 + 已部署执行能力 + Runtime 配置可用且有相同指纹的发布证据 + 没有准确的上游禁用证据。public-config、begin/complete 共用该判定。

| 情况 | 默认处理 |
|---|---|
| 管理 API 超时、权限失效、快照到期 | 后台 unknown/stale 并告警；不单独阻断已发布、运行配置有效的登录 |
| 完整发现证明所选方法对所选应用关闭 | 暂停对应新登录；不改写本地选择，不影响其它路径 |
| Runtime 缺配置、Secret/JWKS 信任失效、认证响应核验失败 | 拒绝该次或该路径，记录准确原因；不偷偷回退另一供应商 |
| 管理员暂停 | 拒绝新事务及未完成登录，已有会话按原策略验证 |
| 管理员安全撤销 | 拒绝新登录并撤销指定范围既有会话 |
| 管理员显式启用严格新鲜检查策略 | 超期按策略拒绝；后台明确展示此可用性代价 |

同步频率和检查期限是可配置观察 Policy，不是默认全局断路器。网络故障不等于上游明确关闭，unknown 也不能覆盖已有明确关闭证据而擅自恢复。

认证 ID token/断言期限用于接受本次证明；平台业务会话按自身策略续期。只有明确要求依赖供应商持续授权的路径才保存、续期核验持久租约。当前 refresh 丢失原供应商期限需要按这一语义调整，不能直接把短期 proof exp 当长期会话上限，也不能未经审核全部忽略上游约束。

## 8. SDK、UI、API 和 CLI

SDK/UI 始终调用平台协议，getConfig 返回全部安全可用路径：connectionKey、kind、interaction、显示名称、顺序和能力。指定 key 精确执行；省略时只在同种方式/交互里选排序首个，开始后不自动换供应商。未知交互不默认当密码。SSR 读取用户/配置，浏览器与后续多平台通过独立 transport 管理各自凭据。

管理 API 复用 catalog、Integration 配置/状态/方法、rediscover、Connection 检查和 Realm Binding 入口。共用凭据仍 write-only；管理凭据与登录凭据分开。第三方通过标准 OIDC 或部署期审核的 Driver/Remote 凭据适配扩展，控制台不下载执行代码。

CLI 保持单包、通用 API 调用和具名会话。Agent 在当前 dev 环境按实际操作组合配置→发现→导入→发布→登录→刷新→退出→撤销；需要用户同意的真实 OAuth 步骤由用户授权，不固化到 CI。失败记录分清认证失败、平台归属拒绝、管理检查未知与会话撤销。

供应商创建账号和平台归属不是同一数据库事务。平台拒绝不产生业务 Session；记录事务失败/关联待完成，允许重试。保留合法供应商账号，不因暂时归属失败自动删除；清理只处理明确的临时资源。

## 9. 独立交付与真实验收

| 变更 | 范围与完成证据 |
|---|---|
| auth-federation-foundation | 标准 OIDC/JWKS、独立签名的必要 Remote 凭据证明、按来源锚点准入与 local fixture 闭环；不依赖真实 Google |
| auth-provider-method-management | Integration/Connection、方法目录、健康与可用性分离、后台/SDK/UI 同步；独立控制面和行为测试 |
| better-auth-oidc-pilot | 真实固定版本独立服务、私有存储、标准 OIDC 与平台 Session；可使用本地登录，不依赖 Google 才归档 |
| 实际外部验收记录 | Google/Auth0/Supabase 真实回调、原始证明、邮箱变更及管理配置；[单独清单](AUTH_PROVIDER_ACCEPTANCE_PLAN.md)，缺凭据保持待验收 |

原 29 项大变更保存在 [历史方案](../../auth-provider-broker-services-v1/README.md)，状态是被修订替代，未作为“完成变更”归档。service-protocol.ts 已收敛为必要 Remote 凭据的 optimus.auth-credential/v1；原 2.1/2.2 不追溯勾选，新基础变更按实际验收记录完成状态。

## 10. 官方依据

- [OIDC Core](https://openid.net/specs/openid-connect-core-1_0.html)：标准交互、issuer/subject、nonce、ID token 验证；不是供应商内部管理协议。
- [OAuth Security BCP](https://www.rfc-editor.org/rfc/rfc9700.html) / [JWT BCP](https://www.rfc-editor.org/rfc/rfc8725.html)：PKCE、算法/发行者/受众约束和不同 token 类型验证边界。
- [Microsoft claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference)：pairwise sub、同租户 oid、可变且不可信的 email；[Supabase Azure](https://supabase.com/docs/guides/auth/social-login/auth-azure)：邮箱验证证据的具体限制。
- [Better Auth OAuth Provider](https://better-auth.com/docs/plugins/oauth-provider)：可作为 OIDC IdP；需 JWT/JWKS 模式，不能用关闭 JWT 插件后的 HS256 模式满足本设计。
- [Better Auth Database](https://better-auth.com/docs/concepts/database)：官方运行数据库 Adapter 和插件 schema；本项目继续单一 TypeORM 迁移。
- [Supabase OAuth Server](https://supabase.com/docs/guides/auth/oauth-server)：另有标准服务能力，是否已在现有测试项目启用与精确 Google 路径需单独核验，不能默认等同当前 supabase-jwks Driver。

## 11. 当前实施与测试数据基线（2026-09-30）

实例共享配置、方法目录、Management Adapter、管理员试登录、按 Runtime 指纹发布、实例/路径/Binding 的暂停与撤销已接通。导入不自动发布；用于试登录的 Binding 保持未发布；后台发布接口要求当前指纹的配置/Runtime 准入，试登录记录作为可选验收，不依赖 UI 按钮限制。Supabase Google 使用服务端 PKCE 和当前 Google UserInfo 证明，真实外部授权仍待验收。

Better Auth 试点为独立 Node ESM 服务，固定 1.7.6，官方 SQL 运行 Adapter 配合 12 张 op_ba_* 表的统一 TypeORM 迁移。SQLite/MySQL 的真实 OIDC/PKCE/JWKS/UserInfo 已验证；平台 RCAM/Session 的实际服务测试覆盖 Domain 隔离、身份冲突不发会话与暂停/撤销。已注册 RP 的 secret/callback/PKCE 配置不一致时拒绝启动。

项目未上线，旧测试数据不承担兼容要求。按用户授权，当前 dev SQLite 数据库已完全重建，使用项目现有 TypeORM migration 和正常 /setup 初始化流程。临时的 Auth 专用清理脚本已撤掉。本次新增的旧 Session 元数据回填和 bootstrap 旧标签转换已删除。结构仍由统一 TypeORM 迁移维护；管理员及认证配置通过当前控制面重新创建。

真实 dev 控制面 CLI 的配置→导入→试登录→发布→登录/刷新/退出→暂停/撤销已完成，Better Auth 独立服务和 Linux frozen 安装/运行也已验收。详见 [真实 dev 记录](../records/AUTH_DEV_ACCEPTANCE_2026-10-01.md)。真实 Google/Auth0/Supabase OAuth 与跨供应商外部联系证明继续单独记录。

后台配置收敛已实施，具体页面和接口见 [后台配置设计](../../../AUTH_ADMIN_CONFIGURATION_DESIGN.md)，实际检查与未完成门槛见 [验收记录](../records/AUTH_ADMIN_CONFIGURATION_VERIFICATION_2026-10-01.md)。

2026-10-01 后续：Auth0 数据库、Supabase 身份交换及 Auth0 Google 实际授权已通过。内部身份和邮箱证明使用相同 issuer 归一化；归档仅更新归档字段，保留撤销版本，新版本必须重新取得试登录证据。[实际记录](../records/AUTH_EXTERNAL_PROVIDER_ACCEPTANCE_2026-10-01.md) 保留其开发密钥和未验收多来源边界。
