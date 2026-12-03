# Design

## Context

见 proposal.md。现状的三层骨架（integration / connection / realm）已能跑通两条线，但消费策略错放在注册层、应用只是行级枚举、管理端走平行子系统——联调中三类真实缺陷（路由不生效、唯一性绕过、护栏绕行）及一个 ORM 读取缺陷（admin-sso 三处 `select:false`）已修复并入库，是目标语义的验证素材而非要保留的包袱。

**前提（与实施方已确认）：本变更不做向后兼容。** 产品未上线，允许零负担重构：不留过渡字段、不做合并读取、不留旧端点别名；存量数据以一次性迁移或重建开发库处理。文档与 UI 不需要「权威层过渡期」表述。

关键约束（保留）：审计覆盖全部变更；凭据永不进公开配置；身份校验与权限在服务端执行；SQLite/MySQL 走统一 TypeORM 迁移。

## Goals / Non-Goals

**Goals**

- IdentitySource（纯注册）/ LoginMethod（消费句柄）/ Application（一等公民消费方）三层干净模型，一次性切到位；
- 消费策略（loginDomains/ssoEnforced/会话与绑定策略）唯一权威在方式层，来源层同名字段直接移除；
- 统一链承载全部事务，管理端 SSO 成为 admin-app 的完成策略，旧平行端点直接删除；
- 应用可注册：新增应用零代码分支；内置 `client-app`、`admin-app`；
- P3 供应商实现抽为独立 package。

**Non-Goals**

- 不改协议运行时语义（OIDC/PKCE/JWKS 等已联调验收的行为）；
- 不动 C 端会话刷新协议与管理员密码登录链；
- server-sdk 自省（introspect）路径为既有能力且本变更不改形状，「业务服务消费登录态」非本变更交付物；
- SAML/SCIM 仍为明确延期的未来立项；
- 服务级拆分（auth-service-extraction）不在本变更，但模型须与其兼容。

## 模块地图（开发者视角）

目标态下每个模块的职责、存在形态与本变更的改动面：

| 模块 | 职责 | 存在形态 | 本变更改动 |
| --- | --- | --- | --- |
| `@mosaic-base/auth-provider-contract` | 供应商契约类型与校验：manifest、inspection、method descriptor、表单 schema | 独立 package（纯类型，无运行时依赖） | 不动；P3 作为 auth-providers 的公共契约 |
| `@mosaic-base/auth-providers`（P3 新建） | 供应商实现：ProviderOnboardingRegistry、内置 adapters（oidc/feishu/supabase/auth0/better-auth/username-password）、Driver 协议栈（generic-oidc/local-password/feishu） | 独立 package，Core 启动时加载注册 | P3 从 Core 迁出；P1/P2 期间仍在 Core 内演进 |
| Core `client-auth` 编排层 | IdentitySource/LoginMethod/Application 三实体的存储与生命周期；统一认证链（事务/begin/callback/complete）；按应用的完成策略；会话签发（client/admin 两种）；域名路由与强制 SSO；控制面 API；审计 | Core 内 Nest 模块 `packages/core/src/system/client-auth/` | **P1+P2 主战场**：策略归位、应用实体化、统一链应用归属、admin 完成策略迁入 |
| `@mosaic-base/auth-sdk` | 应用前端客户端：public-config/discover/begin/session/refresh | 独立 package | 不变（消费面形状稳定） |
| `@mosaic-base/auth-ui` | 登录面板组件（identifier-first、form/redirect/custom-ui 三模式） | 独立 package（React） | 不变 |
| `@mosaic-base/server-sdk` | 业务服务端：服务身份签发、登录态自省、shell bootstrap | 独立 package | 不变 |
| mosaic-admin 认证管理 | 管理界面三段式：供应商来源 / 登录方式 / 应用 | Admin 应用内页面组件（`auth-workspace.tsx` 重排） | P1（去来源策略字段、放白名单）+ P2（三段式） |
| 应用方（mosaic-default-site / portal / 业务应用） | 消费侧：auth-sdk + auth-ui 拿面板与会话；server-sdk 自省 | 各应用自身仓库代码 | 不变——目标就是「新应用只需注册 + 接 SDK」 |

开发者按期要动的模块：

- **P1**：Core `client-auth`（控制面写入路径 + 迁移脚本）+ mosaic-admin（来源表单去字段、管理域放白名单）；
- **P2**：Core `client-auth`（Application 实体与迁移、统一链应用归属、admin 完成策略处理器）+ mosaic-admin（三段式重排）；
- **P3**：新建 `auth-providers` package + Core 加载点收口 + 构建/compose/CI。

## Decisions

### D1：干净模型直接落库，不留兼容列

新增 `AuthApplicationEntity`（key/name/入口语义/会话签发器引用/完成策略引用）与方式对应用的发布关系；`AuthConnectionEntity` 就地演进为 LoginMethod（字段已覆盖所需：driverKey/methodKind/publicConfig/credentialRef/readinessSnapshot），`entryDomain` 列由迁移改写为 `applicationKey` 引用后删除。`AuthRealmEntity` 保留为应用内登录入口（C 端每项目一个；管理端一个内置入口归属 admin-app，见 D9）。内置应用在迁移中注册：`client-app`（吸收全部 client 行）、`admin-app`（吸收全部 admin 行）。**Application 不持任何封闭类型枚举（无 entryKind 之类的判别字段）——`client-app`/`admin-app` 是内置的两行数据而非两种应用类型，行为差异全部来自行内的能力引用（会话签发器/完成策略）；代码中出现按 applicationKey 值分支（如 `=== 'admin-app'`）即设计违规。**

拒绝的备选：保留 entryDomain 双写一个版本——零负担前提下纯属负债。

### D2：消费策略一次性归位，无过渡期合并读取

来源层 loginDomains/ssoEnforced 在写入侧立即拒收、读取侧直接移除；存量值由迁移脚本搬到派生方式（幂等、可对账）。今天实现的 `collectLoginDomainClaims` 合并逻辑完成其联调使命后随迁移完成删除，路由/强制/唯一性只读方式层。

### D3：同一来源多应用消费 = 多派生方式

importMethod 演进为按（上游方式 × 目标应用）派生：一个 Keycloak 来源 → client-app 方式（域名/强制策略）+ admin-app 方式（预绑定策略），策略互不污染。凭据处置：派生方式行的 `credentialRef` 置空，运行时统一回落到来源行凭据引用（与 `AuthProviderSourceService.resolve` 现有回落一致），不复制密文；`credentialVersion` 随来源行；会话侧记录的 connectionSessionVersion 仍按方式行自身 sessionVersion，互不影响。

### D4：统一链按事务应用归属分流，旧管理端 HTTP 入口直接删除

现状要诚实：管理端 SSO 的事务完成今天**已经**挂在统一链上（`completeTransaction()` 内按事务 entryDomain 直接调用 admin 完成逻辑，与 C 端共用同一 `start()`/`complete()` 骨架）；真正平行的是三个 HTTP 入口（admin begin/exchange/link controller）和散落各处的 entryDomain 相等判定（关卡③）。本决策的真实改动面因此是：

1. 事务模型增加 `applicationKey`（由发起入口解析写入）；关卡③由「realm.entryDomain === 事务域 === connection.entryDomain」改写为「事务 applicationKey ∈ 方式已发布应用集合」（begin/complete/challengeStatus 等处统一替换）；
2. 完成策略**按事务所属应用行的策略引用分发**（非按 applicationKey 值分支）：完成策略是注册表中的具名 handler（JIT 默认策略、预绑定+票据交接策略……），Application 行持 `completionPolicyRef` 选择其一；内置 `client-app` 行引用 JIT 策略（现行为：JIT/强制判定/C 端会话），内置 `admin-app` 行引用预绑定策略（既有预绑定判定 + 票据交接，代码原位保留，仅改为经引用触达）。第三应用复用任一内置策略 = 插入一行选同一引用，零代码；会话签发器同理（Application 行持 `sessionIssuerRef`，内置签发器为 C 端会话签发与票据/BFF 交接签发两种）；
3. `admin-sso.controller` 的 begin 收敛进统一链 begin（管理端 BFF 改调统一 begin 并声明 admin-app）；exchange 保留为 BFF 部署边界；旧管理端 begin 端点删除、不留别名（仓库外无消费者）。

事务锁定的 `configFingerprint` 构成随配置键边界（D8）重定：协议配置变更仍使旧事务失效，纯策略（域名/强制）变更不再误伤在途事务——以用例固化。

### D5：预绑定与票据保持独立领域模型，查找键随方式演进迁移

`AdminAuthIdentityEntity` 与票据状态不动，归属语义改为 admin-app 的绑定策略数据；查找键由 connectionId 演进为方式引用——既有预绑定行由幂等迁移重挂到演进后的方式（唯一索引 (method, issuer, subject) 语义不变），迁移可重放、对账报告比对行数与命中。

### D8：三层配置键边界 + 事务指纹白名单（JSON 键的归属，一次写清）

publicConfig 均为 JSON 列，本变更按键归层，杜绝「谁都能写」：

- **来源层（IdentitySource）**：协议配置——`issuer`、`clientId`、`discoveryUrl`、`jwksUrl`、`scope`、`redirectUri`（IdP 应用注册的协议属性，平台回调地址按部署固定）+ 凭据引用；健康度取 `discoverySnapshot`/`lastDiscoveredAt`（与现有巡检管线一致，不新造字段）；
- **方式层（LoginMethod）**：消费策略——`loginDomains`、`ssoEnforced`、`sessionPolicy`、绑定/展示策略；
- **应用层**：Application 持入口语义与能力引用（`sessionIssuerRef`/`completionPolicyRef`）；入口配置值（`completionRedirectUri`、`firstLoginLink` 等）存 Realm 行；Application **不持封闭类型枚举**，行为差异只来自能力引用。

持久层不再把来源键写进方式行（两段式各自成列）；运行时读取侧保留唯一合并点 `AuthProviderSourceService.resolve`，但其返回拆为 `protocolConfig`（来源层）与 `policyConfig`（方式层）两段，调用方各取所需。**事务指纹 `configFingerprint` 只哈希来源层协议键白名单（issuer/clientId/redirectUri/discoveryUrl/jwksUrl/scope + 凭据引用与版本）**：协议配置变更使在途事务失效；纯策略键（loginDomains/ssoEnforced）变更不误伤在途事务；enforced 防锁死护栏的 issuer/clientId/redirectUri 对比同属该白名单，语义不松动。

### D9：Realm 持标量 applicationKey；方式的应用归属只经发布关系（裁定 H1）

- **Realm（应用内入口）持标量 `applicationKey`**：一个入口唯一归属一个应用；管理端内置入口归属 admin-app，其现有配置（`completionRedirectUri`、`firstLoginLink`）原位保留在 Realm 行——begin 寻址与完成策略读取路径不变，仅归属键从 entryDomain 换为 applicationKey。
- **LoginMethod 不持标量 applicationKey**：方式对应用的关联**只**经发布关系（既有 RealmConnection binding 演进为「方式 × 应用入口」发布记录）。携带消费策略的方式按目标应用各自派生（D3），天然一方式一应用策略集；无策略的纯协议方式可经多条发布记录出现在多个应用。关卡③判定 = 事务入口 Realm 的 applicationKey ∈ 方式已发布应用集合（经发布记录查证），不存在两个事实源。

`AdminAuthIdentityEntity` 与票据状态不动，归属语义改为 admin-app 的绑定策略数据；查找键随 D3 由 connectionId 演进为方式引用。

### D10：enforced 是标识级约束、全局生效，按声明方收敛允许集（收尾裁定 H1）

账号目录跨应用共享，而强制判定按应用收敛时，注册第三应用（引用 client-jit）发布一个本地密码方式即可绕过 `ssoRequired`——换应用入口即绕过强制。裁定：

- **enforced 域名的作用域是标识级、全局生效**：判定取「任意应用」已发布声明的**并集**（声明方允许集），不是按登录所属应用分桶、更不是全局 map 先写者占位。
- 命中 enforced 域名时，仅允许集内 Connection（声明 enforced 的方式）可为账号建立会话或绑定该邮箱；经任何其它方式的登录/注册/换绑在会话签发前拒绝（`ssoRequired`）。
- 多应用同域名各有声明方时允许集取并集（各声明方都是管理员显式指定的企业身份源）；已验证证明路径与换绑路径同口径。
- 无已验证证明的路径（如不声明域名的 IdP 建立独立账号）不受约束——强制约束的是**已验证标识**，不是邮箱字符串。
- spec「强制语义按应用隔离」按此裁定改写：admin-app 的 enforced 同样约束 C 端已验证标识路径，反之亦然。

### D11：预绑定门禁与管理端方式列举按能力泳道判定，不按应用字面归属（收尾裁定 H2）

「第三应用零代码复用 admin-prebind 泳道」此前跑不通：预绑定登记硬编码「发布到 admin-app」，管理端方式列举硬编码「AuthEntryDomain.ADMIN」。裁定：判定口径统一到 `completionPolicyRef`（与完成分发 completionLane 同一口径）——

- 预绑定登记门槛 = 方式已发布到某 `completionPolicyRef=admin-prebind` 的启用应用入口（含第三应用）。
- `adminPublicConfig(applicationKey)` 列目标应用（缺省 admin-app）admin-prebind 泳道的 redirect 方式；C 端 `publicConfig` 只列 client-jit 泳道应用。两入口对称按泳道过滤。
- `AuthEntryDomain` 仅保留展示派生语义，不再是行为判定依据。

### D6：UI 三段式

认证管理界面：「供应商来源 / 登录方式（含发布目标应用与策略）/ 应用」。来源表单无消费策略字段；管理域对话框白名单删除，OIDC 类供应商全域可选。

### D7（P3）：能力萃取分两级——组合式包先行，存储适配是期权

- **P3a 组合式萃取**：抽出 `@mosaic-base/auth` 能力包（实体与迁移 + 统一链 + 控制面 + providers），对外暴露组合 API：`createAuthCapability({ dataSource, auditSink, userDirectory, sessionStore })`。数据层保持 **TypeORM + 与宿主共享单 DataSource**——这是有意决策：SQLite/MySQL 双驱动 TypeORM 已天然覆盖，共享库让审计同事务、会话 join 用户、单套迁移跑批继续成立。Core 经组合 API 完成初始化；Admin 继续封控制面接口；登录走服务端实例 + auth-sdk（形态与现状一致）。供应商子包 `@mosaic-base/auth-providers`（registry+adapters+driver）随此一并迁出，依赖 `auth-provider-contract`。
- **P3b 存储适配 SPI（deferred 期权）**：仅当出现真实第二个消费者且其需要把 auth 表放进入与宿主不同的数据库/ORM 时才立项——定义 StorageAdapter SPI（auth 表集合读写 + 迁移契约），首批 TypeORM-sqlite/mysql 两实现。触发判据：有具体项目真的这么做。开源分发所需的 semver/发布流程随 P3b 一并验收。
- 拒绝的备选：一步到位做全量 DB adapters——在唯一消费者的现实下是纯成本（跨域 join 断裂、双套迁移、Auth.js 式 adapter 蔓延税）。

### D7 附：组合 API 与 SPI 清单（P3a 交付形状）

对照 `client-auth.module.ts` 现状的真实依赖，组合 API 显式注入以下 SPI——缺一项即 P3a 不可立项：

```ts
const auth = await createAuthCapability({
  dataSource,                     // 宿主共享的 TypeORM DataSource（包内实体+迁移随其跑批）
  // 存储与状态
  sessionStore: authStateStore,   // 认证状态后端（DB 原子 / Redis；= AuthStateStoreService）
  // 会话签发（两域分开，签发到宿主侧或包内经 SPI 声明归属）
  sessionIssuer: {
    client: clientSessionIssuer,  // C 端 JWT 签发 + secret（现 ConfigService CLIENT_USER_JWT_SECRET）
    admin: adminSessionIssuer,    // 管理端会话签发（现 AdminSessionService，宿主 user 模块，跨边界经 SPI）
  },
  // 出口 / 注入点（包不拥有这些表与服务，经 SPI 消费）
  auditSink: operationLogs,       // 审计出口
  userDirectory: { admin, client },// 双域用户目录（admin=UserEntity 线；client=ClientUserEntity 线）
  loginProtection: protectionSvc, // 统一链与管理端 begin 的限流/防爆破（LoginProtectionService）
  secrets: { cipherKey, jwtSecrets }, // 凭据加密钥 AUTH_SECRET_ENCRYPTION_KEY + 会话 JWT secrets
  verificationSenders,            // CONTACT_VERIFICATION_SENDER / SMS_SENDER
  authzPrincipal,                // 管理端主体超管判定 hook（控制面控制器鉴权）
  serviceRegistry,               // remote driver 服务定位（或声明该控制面留宿主侧）
});
await auth.migrate();             // 包内 schema 迁移（幂等、TypeORM 机制；排序约定见 Risks）
// Core 挂载 auth.controllers()；Admin 封 auth.controlPlane() 做管理界面；
// 登录侧应用经 auth-sdk/auth-ui 消费（形状不变）
```

**实体边界裁定（P3a 立项前置）**：包内实体对宿主用户实体的硬外键（`auth-account-identifier → ClientUserEntity`、`admin-auth-identity → UserEntity` 等）在共享 DataSource 下构成跨包迁移排序约束与单向依赖反例。裁定：包表**不持对宿主用户表的 FK**（由宿主侧保留约束或去除），包内经 userDirectory SPI 软关联；宿主用户表迁移先行（跨包迁移排序约定）；admin 会话签发器留宿主 user 模块，经 `sessionIssuer.admin` SPI 注入——包不反向依赖宿主会话实现。

## Risks / Trade-offs

- **包实体边界（P3a 最大真实风险）**：包内实体现对宿主用户实体有硬外键——共享单库下意味着跨包迁移排序约定、宿主删用户的级联穿透、包→宿主 import 违背单向依赖。按 D7 附的实体边界裁定处置（去 FK 软关联 + 迁移排序 + admin 签发器留宿主），处置本身需一个迁移验证轮次；
- **会话服务拆分边界**：ClientSessionService 与 AdminSessionService 分属包与宿主 user 模块，admin 完成策略跨边界调用——SPI 接口若首版设计过窄，P3a 时会大面积返工，SPI 清单（D7 附）必须在抽包前定稿并冻结；
- 零兼容意味着切换窗口内开发库需要重建或迁移——预上线阶段可接受，迁移脚本幂等即可；
- 一次切到位的回归面较大——用既有 1162 单测 + sqlite HTTP 验收套件 + 两条 Keycloak probe 脚本（入库后）做行为级回归兜底；
- 应用注册表不预设通用 RBAC，先数据驱动内置两应用 + 可注册新增；
- P3 抽包改变构建与 Docker COPY，权重低于 P1/P2，允许延期。

## Migration Plan

1. **P1 策略归位**：方式层唯一权威 + 来源字段移除 + 存量一次性迁移（幂等）+ UI 去字段/放白名单；
2. **P2 应用实体化 + 统一链**：AuthApplicationEntity 迁移（entryDomain → applicationKey → 删列）、统一链应用归属、admin 完成策略迁入、旧端点删除、UI 三段式；
3. **P3 包化**：抽 auth-providers 包，构建/compose/CI 同步，补微信 Driver spec 缺口；
4. 回滚：迁移幂等可重放（重跑不产生重复行）；逆向以 dry-run 对账报告人工逆推，不承诺自动逆迁移。

## Open Questions

- （已随 D9 定稿：Realm 保留为应用内入口，管理端同构。）
