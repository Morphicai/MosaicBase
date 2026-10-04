# C 端 Auth 多供应商与多登录方式设计

> 状态：目标设计，待分阶段实施。2026-09-28。
> [当前实现与已验证范围](../../../AUTH_ARCHITECTURE.md)仍是运行事实；本文描述下一阶段的目标契约。
> 先实施 Auth0、Supabase 路径，但核心契约应允许经审核的第三方供应商接入。
> 认证与账号归属结构命名为 [RCAM（Realm–Connection–Account 模型）](../../../AUTH_RCAM_MODEL.md)：这是本项目提出的目标模型，不是已交付的行业标准。

> **2026-09-30 收敛入口：**后续实施以 [Auth Broker 最终架构](AUTH_BROKER_FINAL_DESIGN.md) 为准：平台底层模型仍由我们维护；Better Auth 作为独立供应商微服务和自定义 Auth 试点。本文保留多方法、别名与安全关联的细节；与最终设计冲突的集成／部署安排按新方案处理。[整体需求与架构 review](../records/AUTH_ARCHITECTURE_REVIEW_2026-09-30.md)区分设计覆盖与实际交付。

## 方案定稿摘要（待实施）

1. **Realm 由管理员创建**：管理员按项目需要创建、命名和配置 Realm，决定各 Realm 发布手机、邮箱或 Google 等方式及其顺序；创建时显式选择共享现有 Identity Domain 或使用独立 Domain。系统只使用实际配置的 Realm，不内置固定的项目分类。用户的稳定内部身份是 `ClientUser.userId`。
2. **登录路径独立**：一条 Connection 表示一条具体 Provider＋方式＋交互路径。同一 Realm 可以同时发布直连 Google、Auth0 Google、Supabase Google及多条邮箱路径；管理员逐条核验、排序和启停。SDK 返回全部可用路径，默认 UI 逐条展示，用户选择后事务锁定该 Connection。
3. **归属证据分层**：先查准确外部身份 `(domain, connection, issuer, subject)`；再查本次认证可核实的 Google `iss + sub` 规范身份；最后按 Domain Policy 检查已验证邮箱／手机号候选。不同 Provider 的同邮箱身份在可信证明和策略满足时可归属同一 `ClientUser`；证据不足时补验证，已归属不同用户时停止静默合并。
4. **别名在 Domain 内唯一**：正式绑定的邮箱、手机号、用户名按 `(domain, kind, normalized-value)` 唯一指向一个 `userId`，不含 Connection。同一账号可绑定多个不同的已验证邮箱；一个人可持有多个邮箱或多个账号，平台不判断自然人唯一性。待验证值不占正式登录别名。手机号是当前登录别名，号码换主时短信 OTP 单因素无法证明仍是原持有人。
5. **会话与业务授权**：平台自行签发携带 Realm／Domain／认证方式的会话；浏览器只持有平台 Cookie。两个 Realm 共享账号并不自动授权访问彼此的专属业务资源，资源要显式校验可接受的 Realm／Domain 和认证强度。

数据表关系、一个用户的示例记录及多个 Realm 的可选拓扑见[账号标识技术设计](../../../AUTH_ACCOUNT_IDENTIFIER_MODEL.md)；模块与数据流见[可交互目标架构图](../../../../.birdview/auth-multi-provider-target.html)。

## 1. 目的与要求回顾

### 1.1 目的

用平台自己的 Realm、身份目录与会话统一承接 C 端登录。管理员按项目决定开放哪些真实可用的登录路径；C 端通过配置发现它们；SDK 保持跨平台和供应商中立；默认 Auth UI 快速接入，项目也能仅用 SDK 自定义界面。最终进入业务链路的身份一律是平台 `ClientUser` 和可撤销平台会话。

### 1.2 已确定要求

1. 一个 Realm 可以同时开放多条同类路径，例如直连 Google、Auth0 Google、Supabase Google，也可以同时开放多条邮箱密码或邮箱验证码路径。SDK 和默认 UI 都不能把同类路径强制收敛成一个。
2. 登录方式来自真实 Connection、Realm 绑定、供应商配置及就绪检查。环境变量、Driver 名称或上游存在 Google 开关，都不能单独证明这条路径可用。
3. 管理员可以独立配置、核验、排序、开放、暂停与撤销每条路径；全局 Connection 操作和单 Realm 发布操作需要清楚区分。
4. `email`、`username`、`phone` 是可分别开放的标识类型，任何一条密码路径只需选择非空子集，用户账号也只需绑定其实际使用的标识；密码、邮件验证码、邮件链接和 OAuth 跳转是认证流程。同一个 `ClientUser` 可以绑定多个不同的已验证邮箱，并同时拥有用户名、手机号及多条供应商身份。不同邮箱不会因为推测持有人相同而自动合并账号。
5. 账号归属策略可在共享身份目录上同时启用邮箱和手机号匹配。它们是业务上的候选归属键，不取代不可变的 `ClientUser.userId`；不同 Provider 的同邮箱登录（例如 Auth0 Google 与未来 Supabase Microsoft）在两侧邮箱证明满足 Domain Policy 时可以自动映射同一用户，证明不足时进入补验证。经可信适配器核实为同一 Google `sub` 的多条 Google 路径也可自动映射同一平台用户。
6. SDK 返回全部已发布的路径及安全能力描述；默认 UI 逐条渲染。用户点击哪条路径，UI 就把该 `connectionKey` 传给 SDK。
7. 只向浏览器交付平台 HttpOnly Cookie，不把上游 access/refresh token、密码、密钥或管理凭据写进浏览器状态、公开配置或日志。服务端渲染使用请求级、只读 Auth 客户端；浏览器可订阅用户状态变化。
8. 依赖方向保持 `auth-ui → auth-sdk → 平台 Auth API`。SDK 核心不依赖 React、Next、浏览器全局对象、Auth0 或 Supabase SDK；未来 React Native 可使用不同传输及安全存储。
9. 项目尚未上线，新接口不保留旧调用别名；数据迁移、身份和密钥安全仍需严格处理。SQLite、MySQL 使用统一 TypeORM 迁移；PostgreSQL 启动阻断另行修复并验收。

### 1.3 当前事实与本设计的差距

- 已实现：`default-client` Realm、平台会话、内置密码登录／注册、直连 Google 的后台逻辑、`public-config`、独立 SDK/UI、Portal SSR。真实 Google 授权码端到端验收仍未完成。
- 已有 Auth0 通用 OIDC Driver；它可以由管理员固定上游 Auth0 Connection，但现有历史 Auth0 Connection 没有被核实或公开为具体 Google／邮箱路径。
- 现有 Supabase JWKS Driver 验证已有 access token，尚不能从平台发起 Supabase Google 或邮箱登录并完成平台回调。
- 设计起点时 `methodKind` 仅有 `google | password`，默认 `AuthPanel` 只取第一条 Google/密码路径。当前 UI 已展示全部就绪 Google 路径并允许选择多条密码 Connection，管理员可按 Realm 调整绑定顺序、启停和默认项；手机 OTP 尚未发布。这些迭代期形状不构成兼容承诺。
- 当前 Connection 全局停用会撤销相关会话。单 Realm 绑定停用与既有会话续期／验证之间尚无完整、显式的操作语义。

## 2. 核心概念与选择规则

| 概念 | 职责 | 示例 |
|---|---|---|
| Integration | 一个供应商实例及管理能力 | Auth0 Tenant、Supabase Project；平台自带方式无需远端 Integration |
| Connection | 一条具体、可独立核验的登录路径 | `auth0-google`、`supabase-email-password`、`username-password` |
| Realm Binding | 某项目是否发布这条路径及其展示设置 | 项目 A 开放 Auth0 Google，项目 B 不开放 |
| Method Kind | 用户选择的认证方式 | `google`、`password`、`email_otp`、`email_link`；允许注册扩展值 |
| Interaction | 前端与平台如何开始／完成该方式 | `redirect`、`credential-request`、`challenge`、`email-link` |
| Identifier Kinds | 该路径允许用哪些标识查找账号；每种可独立开放 | 可仅 `["email"]`、仅 `["username"]` 或任意非空子集；Google 跳转可为空 |
| Provider Key | 后台适配器所属供应商 | `platform`、`auth0`、`supabase`、经审核的其它值 |

一条 Connection 对应一个可独立启停的用户路径。一个 Integration 可以产生多个 Connection；同一个 Realm 可以绑定多个同类 Connection。`methodKind` 与 `interaction` 分开：例如 Auth0 邮箱密码经托管页跳转，Supabase 邮箱密码经平台表单提交，两者同属密码方式，但交互不同。

对同一个平台密码 Connection，邮箱、用户名、手机号是同一密码凭据可使用的不同入口，不要求用户同时具备三项。管理员分别开关标识类型；UI 只显示当前路径允许的标识；后台只接受已绑定到该用户、符合该标识验证 Policy 的值。邮箱验证码、手机号验证码和邮件链接另有自己的 Connection／流程，不能因为密码路径允许邮箱就宣称验证码已可用。当前内置密码 Policy 已允许管理员选择非空 `loginIdentifiers` 子集；目标 UI 应把这一选择清楚呈现。

平台用户仍只有一个不可变 `userId`。邮箱与手机号可以同时绑定到这个用户，并分别成为登录入口；用户名也可绑定到同一用户。对不同 Provider 返回的同名邮箱／手机号，先由身份目录查找候选用户，再依据第 9 节的验证和冲突规则关联。管理员配置的是某个身份目录允许哪些归属键及其证明门槛，不是在用户表上建立两个数据库主键。

默认 UI 展示全部已发布路径，并使用管理员设置的、相互可区分的名称。两条 Google 路径显示两个入口；两条邮箱密码路径应在用户输入密码前明确选择。项目可以自定义分组、突出首选项或折叠展示，但公开配置和 SDK 不隐藏其它路径。

SDK 的无 `connectionKey` 便捷调用只能在调用方已明确指定**同一种方式与交互**时，按 `displayOrder`、再按 `connectionKey` 选择第一条。笼统的“邮箱登录”横跨密码、验证码和邮件链接时返回 `selection_required`。选中路径后，认证失败不自动把密码、验证码或 OAuth 回调送往另一供应商。管理员关闭首选路径后，新配置可让下一条成为首选；已开始的事务仍绑定原 Connection，暂停后完成回调应被拒绝并提示重新选择。

| 管理员状态 | 公开配置与默认 UI |
|---|---|
| Auth0 Google 与 Supabase Google 都就绪且发布 | 返回两条 Google 描述符，显示两个可区分入口 |
| 只发布一条 Google，另一条未就绪或暂停 | 只返回并显示已发布的一条 |
| 两条邮箱密码路径都发布 | 返回两条；用户先选择路径，再向所选供应商提交密码 |
| 密码与邮箱验证码同时发布 | 两种流程分别展示，不能由“邮箱”自动决定走哪种 |
| 选中路径在提交后失效 | 显示该路径错误并刷新配置，不将凭据重试到另一供应商 |

## 3. 管理后台

管理台按“供应商集成 → 登录路径 → Realm 发布”展示拓扑，不用单个“可用”徽标混合不同状态。路径列表至少显示：方式、交互、Integration、配置指纹、Credential 引用版本、配置检查、上游检查、最近试登录、发布范围、最后检查时间及安全的失败原因码。

### 3.1 就绪与发布是两个维度

| 维度 | 例子 | 作用 |
|---|---|---|
| 本地配置 | Client ID、Secret 引用、回调地址、Policy、Driver 均有效 | 判定能否尝试发起 |
| 上游配置 | Auth0 方法分配给登录 Application；Supabase 对应认证方式开启 | 判定上游是否接受 |
| 流程检查 | 真实测试用户完成 begin → 回调／challenge → 平台 Cookie | 证明该配置版本曾端到端成功 |
| 管理员发布 | Connection 允许新登录，Realm Binding 开放且排序已设置 | 决定是否进入 C 端公开配置 |
| 运行状态 | 最近检查成功、失败或过期，检查时间与配置指纹一致 | 防止把旧的绿色结果当成当前事实 |

首次发布或变更影响登录的配置／密钥后，要求针对新配置指纹重新完成配置/Runtime 检查；真实试登录作为可选验收。供应商管理 API 凭据是可选的发现手段；没有它时可用人工配置；真实试登录是可选验收，不虚构“上游已核实”。定时检查发现外部设置变化后更新就绪快照；短暂网络故障显示“待确认”，超过明确有效期后从新 `public-config` 移除。管理员本地开关立即生效；供应商控制台的外部修改只能在检查周期内被发现，后台应显示此延迟。

就绪按能力计算，不能只给邮箱方式一个布尔值：`signIn`、`signUp`、`recovery`、`emailDelivery` 分开。现有用户的邮箱密码登录可能可用，而注册确认、找回密码或邮件验证码因投递未配置而不可用。验证码／邮件链接发布必须核验投递、模板、回跳、速率限制与一次性消费。关闭注册时，上游请求必须明确禁止自动创建用户；[Supabase 邮箱无密码文档](https://supabase.com/docs/guides/auth/auth-email-passwordless)说明 `signInWithOtp` 默认可能创建未知用户，适配器需按发布 Policy 设置 `shouldCreateUser`。

### 3.2 管控操作

- **暂停新登录**：从该 Realm 的新公开配置移除，`begin` 立即拒绝；既有平台会话继续按原有效期与撤销状态验证、续期。
- **停用并撤销会话**：除暂停外，按 Realm＋Connection 撤销活跃平台会话与待完成事务，供安全事件使用。
- **全局停用／归档 Connection**：影响所有绑定 Realm；后台列出受影响项目和活跃会话数后执行。归档保留身份、事务及审计引用，恢复后保持未发布。
- **修改顺序与名称**：只作用于当前 Realm；发布新配置版本，客户端重新发现。路径标识不随名称变化。

后台默认只控制**本平台发布**。直接修改 Auth0／Supabase 项目中的认证开关会影响其其它应用，如未来需要，必须另设显示影响范围的高影响操作。

## 4. 数据模型与迁移

邮箱／手机号唯一性的完整 ER 图、候选命中矩阵、号码换主与 Realm 策略见[账号标识技术设计](../../../AUTH_ACCOUNT_IDENTIFIER_MODEL.md)。这里的“唯一”指 **Identity Domain 内每个当前已验证登录别名只归属一个 `ClientUser`**。一个 `ClientUser` 可有多个不同邮箱，平台不约束一个自然人拥有的邮箱或账号数量；Realm 可独立决定是否开放手机登录。

沿用现有表并补齐具体登录路径的字段，不再建第二套供应商配置机制：

| 实体 | 目标数据 |
|---|---|
| `op_auth_identity_domain` | `domain_key`、受校验的身份归属 Policy 与版本；Realm 共享此 Domain 时共用账号别名唯一性、可信来源和冲突底线，策略变更进入管理审计 |
| `op_auth_realm` | 管理员创建的 `realm_key`、`identity_domain_id`、受校验的登录／注册／恢复及会话策略；多个 Realm 可按需求共享 Identity Domain 或显式分离 |
| `op_auth_provider_integration` | `integration_key`、`provider_key`、Tenant／Project 安全标识、可选管理凭据引用、脱敏发现快照与检查时间；一个 Integration 对多条 Connection |
| `op_auth_connection` | 不变的 `connection_key`、可空 `integration_id`、`provider_key`、`driver_key`、`method_kind`、`interaction`、`upstream_method_key`、运行凭据引用、经适配器验证的公开 Policy、配置指纹、生命周期状态；一行代表一条路径 |
| `op_auth_realm_connection` | 唯一 `(realm_id, connection_id)`、`login_enabled`、`display_order`、用户可见名称及必要的 Realm 局部 Policy；不把全局 Provider 开关冒充本项目开关 |
| `op_auth_connection_readiness`（新增） | 唯一 `(connection_id, capability)` 的当前安全结果、配置指纹、`checked_at`、`valid_until`、原因码与最近真实试登录时间；操作日志保留变更审计，不保存原始上游响应或 Secret |
| `op_auth_canonical_identity`（新增） | 唯一 `(identity_domain_id, canonical_issuer, canonical_subject)`，指向一个 `ClientUser`；仅经可信适配器提供可验证原始身份时写入，例如 Google `iss + sub` |
| `op_auth_account_identifier`（目标） | 只保存当前正式绑定的邮箱／手机号／用户名登录别名；一个用户可有多条，唯一 `(identity_domain_id, identifier_kind, lookup_digest)` 指向当前归属用户，**不包含 `connection_id`**；保存加密展示值、验证时间与证明来源。待验证 claim 与历史解除绑定记录不进入当前登录索引；由现有 Connection 绑定的 `op_auth_local_identifier` 统一迁入，不保留两套账号归属索引 |
| `op_auth_external_identity` | 唯一 `(identity_domain_id, connection_id, issuer, subject)` 指向一个 `ClientUser`；每条 Provider 路径保留独立身份与审计来源，不把上游用户 ID 误当作跨供应商规范身份 |
| Identity Domain 归属 Policy | `email`、`phone` 是否用于跨供应商候选匹配，以及可信供应商、证明新鲜度和冲突处理；多个 Realm 共享同一 Domain 时沿用同一规则 |
| 既有身份／会话／事务 | 保留 `connection_id` 和 Realm 归属；事务记录所选路径、state／PKCE 校验材料的受保护引用；会话支持按 Connection＋Realm 撤销 |

Migration 使用同一套 TypeORM QueryRunner 定义运行于 SQLite、MySQL；PostgreSQL 在现有 CLI 的 `datetime` Entity 阻断修复后纳入相同验收。标识使用稳定主键、唯一约束及外键；为 Realm 发布查询建立 `(realm_id, login_enabled, display_order, connection_id)` 组合索引，为外键建立索引。检查时间使用 UTC 语义，PostgreSQL 列映射采用时区感知类型；JSON 只存经过白名单处理的安全配置与快照。邮箱／手机号归一化后只存带密钥的确定性查找摘要和加密展示值，不在用户资料表中复制明文登录事实；手机号采用 E.164，邮箱不擅自去掉 `+tag` 或 Gmail 点号。当前本地标识唯一键包含 `connection_id`，目标归属迁移须移除这一范围差异；新增字段和数据回填在现有数据库备份副本验证，遇到已属于不同用户的相同别名先产出冲突清单，不按邮箱或手机号批量合并历史用户。

管理凭据与运行凭据分开引用 Credential Store，轮换后更新配置指纹并使旧就绪快照失效。数据库与管理员 API 只持有引用、版本和安全摘要。认证验证码、邮件链接令牌与 PKCE verifier 不以明文持久化或进入日志；一次性状态使用具原子消费能力的 Cache，并在数据库记录不含凭据的事务审计。

## 5. 平台 Auth API 与公开配置

`GET /auth/realms/:realmKey/public-config` 是 C 端唯一的方式发现入口，只返回该 Realm 已发布且处于有效就绪窗口内的**全部路径**。示意：

```json
{
  "realmKey": "default-client",
  "version": "configuration-fingerprint",
  "methods": [
    { "connectionKey": "auth0-google", "kind": "google", "interaction": "redirect", "sourceKey": "auth0", "displayName": "Google · 企业账号", "displayOrder": 10, "capabilities": ["signIn"] },
    { "connectionKey": "supabase-google", "kind": "google", "interaction": "redirect", "sourceKey": "supabase", "displayName": "Google · 项目账号", "displayOrder": 20, "capabilities": ["signIn"] },
    { "connectionKey": "username-password", "kind": "password", "interaction": "credential-request", "sourceKey": "platform", "displayName": "平台账号", "displayOrder": 30, "identifierKinds": ["email", "username"], "capabilities": ["signIn", "signUp"] },
    { "connectionKey": "auth0-email-password", "kind": "password", "interaction": "redirect", "sourceKey": "auth0", "displayName": "企业邮箱账号", "displayOrder": 40, "identifierKinds": ["email"], "capabilities": ["signIn"] },
    { "connectionKey": "supabase-email-otp", "kind": "email_otp", "interaction": "challenge", "sourceKey": "supabase", "displayName": "邮箱验证码", "displayOrder": 50, "identifierKinds": ["email"], "capabilities": ["signIn"] }
  ]
}
```

公开字段不包含 issuer、上游 URL、Client Secret、管理状态细节、用户是否存在或供应商 token。`sourceKey` 是稳定且安全的展示／筛选标识，不是 Driver 名称，也不能由浏览器用来指定上游 URL。认证请求永远提交已发现的 `connectionKey`；后台每次重新核对 Realm、绑定、Connection、Driver、配置版本和就绪状态，不能仅相信前一次 `getConfig()`。

沿用统一事务：`POST /auth/realms/:realmKey/begin` 接收 `connectionKey`、动作和必要的标识，返回与该路径对应的 redirect、credential request 或 challenge；`POST /auth/transactions/:id/complete` 只完成该事务；固定的安全回调入口依据服务端事务路由到对应适配器。邮箱验证码发送和邮件链接也属于该事务，不让浏览器选择 issuer、SMTP、供应商 endpoint。当前 Auth session 查询、刷新和退出仍由平台负责，响应禁止共享缓存。

管理 API 在现有控制面扩展：读取路径和逐能力就绪摘要、发起核验／试登录、编辑 Realm Binding 的开放状态／名称／顺序、按 Realm＋Connection 暂停或撤销会话。具体路由实现时与现有控制器合并，不增加等价别名端点。

### 5.1 目标接口

| 接口 | 作用 |
|---|---|
| `GET /auth/control/summary` | 管理员读取 Integration、Connection、Realm 绑定、各能力就绪摘要与受影响会话数；凭据只返回引用和版本 |
| `POST /auth/control/connections/:connectionKey/check` | 校验本地配置与上游状态，写入带配置指纹和过期时间的脱敏检查结果 |
| `POST /auth/control/connections/:connectionKey/test/begin` | 建立隔离试登录事务；完成回调后记录该配置版本的实际结果，不直接发布 |
| `PATCH /auth/control/realms/:realmKey/connections/:connectionKey` | 设置 `loginEnabled`、`displayOrder`、`displayName`；更新公开配置版本 |
| `POST /auth/control/sessions/revoke` | 按 `{realmKey, connectionKey}` 撤销会话与待完成事务；全局撤销另走明确的高影响操作 |
| `GET /auth/realms/:realmKey/public-config` | 向 C 端返回当前发布且就绪的全部安全描述符，支持版本比较 |
| `POST /auth/realms/:realmKey/begin` | 按 `{connectionKey, action, identifier?}` 建立一条受绑定约束的认证事务 |
| `POST /auth/transactions/:transactionId/complete` | 按该事务提交密码或验证码；回调型路径由平台固定回调完成 |

控制面沿用现有管理员认证与权限门禁；发布、全局停用和撤销需记录操作者、目标 Realm／Connection、配置版本与影响范围。项目未上线，实施时直接更新现有端点和调用方，不保留旧状态操作的同义接口。

## 6. SDK 与默认 Auth UI

`@optimus/auth-sdk` 暴露全部 `methods`，不合并同类项；支持 `getConfig()`／`refreshConfig()` 和配置变化通知，与 `onAuthStateChange()` 的用户会话事件分离。框架中立核心按 `connectionKey` 发起／完成事务，封装通用结果 `{data,error}`；密码、验证码和邮件链接可有类型化便捷方法，但不引入 Auth0／Supabase 客户端依赖。浏览器客户端使用 Cookie，服务端客户端按请求只读，未来原生端由独立会话传输适配。

```ts
const { data: config, error } = await auth.getConfig();
if (error) return showConfigError(error);

// 同类方式完整保留；UI 对每项绘制独立入口。
const googleMethods = config.methods.filter((method) => method.kind === 'google');
const emailPasswordMethods = config.methods.filter((method) =>
  method.kind === 'password' && method.identifierKinds?.includes('email')
);

// 用户点击哪一项，就固定使用哪一条 Connection。
const selected = googleMethods[1];
if (selected) {
  const result = await auth.beginRedirect({ connectionKey: selected.connectionKey });
  if (result.data) navigate(result.data.authorizationUrl);
}

const unsubscribeUser = auth.onAuthStateChange(handleUserState);
const unsubscribeConfig = auth.onConfigChange(handleMethodList);
```

上例是目标接口形状；当前 SDK 的 `beginRedirect` 仍要求 `kind: 'google'`，且尚无 `onConfigChange`。实施时统一修改 SDK、UI、Portal 和测试。服务器请求级客户端提供 `getConfig()`／`getUser()`，不启动长期订阅或共享用户单例。`getConfig()` 的缺席代表当前 Realm 没发布该路径，不揭示某邮箱是否在任一供应商存在。

默认 `@optimus/auth-ui` 按返回顺序渲染**每一条**路径，使用适配器提供的安全交互类型选择通用组件：跳转按钮、密码表单、验证码表单或查收邮件状态。多个 Google 按钮都出现，标签必须可区分；多个邮箱密码路径先选路径再填写密码。UI 点击后传准确 `connectionKey`，不尝试“先 Auth0、失败后把同一密码发给 Supabase”。若产品希望折叠或突出某一路径，由宿主 UI 配置呈现方式，SDK 契约保持完整。

Portal `/auth` 页面与 Header 弹窗复用同一 Auth UI；请求级 SSR 使用相同的安全初始配置和会话快照，hydration 后重新核实。页面重新聚焦或收到 `method_unavailable` 时刷新配置；旧页面已发起的事务失败时展示该路径错误，供用户明确选择下一步。配置不可达与“没有开放方式”分别处理。

## 7. 平台自有 Auth 与供应商适配

`default-client` 是平台预置 Realm，**不是预置供应商**。平台自有密码、平台直连 Google 都是可选的独立 Connection，走同样的发布、就绪与会话规则。当前内置密码的邮箱／用户名／手机号是可分别选择的标识类型，只需至少开放一种；平台邮箱验证码、邮件链接只有在真实发送、验证和回跳能力交付后才能发布。

| 路径 | 目标适配方式 | 当前差距 |
|---|---|---|
| Auth0 Google | 平台以固定 Auth0 Social Connection 发起 OIDC code＋PKCE，回调验证后建平台会话 | 现有通用 OIDC 可发起固定 Connection，但缺 Google 路径声明、专门就绪核验和真实验收 |
| Auth0 邮箱密码／邮件无密码 | 优先跳转 Auth0 Universal Login，由 Auth0 管理密码或邮件交互；平台只处理受验证的回调 | 需要明确 Database／Passwordless Connection 与能力，不把任意 Auth0 Tenant 当作某个邮箱方式 |
| Supabase Google | 平台发起 Supabase Social OAuth 的 PKCE 流，安全保存 verifier；Supabase 回调后平台交换 code、验证身份并签发平台会话 | 现有 `supabase-jwks` 只验证已得到的 access token，不会发起或完成此流程 |
| Supabase 邮箱密码 | 平台服务端向固定 Supabase Project 完成密码验证，再映射身份、签发平台会话；上游 token 不交给浏览器 | 需要新增事务适配、注册／确认策略、错误与速率限制 |
| Supabase 邮箱验证码／链接 | 每条独立 Connection 管理发送、一次性验证、邮件模板、回跳和禁止自动注册的 Policy | 需要投递与回调真实验收，不能借密码登录就绪状态发布 |

Auth0 的登录 Application 是否启用了某 Connection，应使用[专用 Connection–Client 查询接口](https://auth0.com/docs/troubleshoot/product-lifecycle/deprecations-and-migrations/migrate-dedicated-connection-endpoints)；旧 Management API 的 `enabled_clients` 字段已弃用。Supabase Auth 配置检查可使用[项目 Auth 配置读取能力](https://supabase.com/docs/reference/api/v1-get-auth-service-config)，但响应需在服务端白名单化，不存储或回显上游 Secret。Supabase 的邮箱 OTP／Magic Link 与邮箱密码是不同流程，且 `signInWithOtp` 对未知用户的默认注册行为必须被发布 Policy 显式约束。

## 8. 第三方扩展契约

一个经审核的供应商包复用现有 Provider Catalog／Onboarding Adapter／Driver Registry，声明版本、配置字段、支持的 Method Kind 和 Interaction、逐能力就绪检查、公开描述符映射、`begin`／`complete`、错误分类及测试夹具。核心负责事务、回调分派、身份目录、审计、限流、会话签发和撤销。Driver 只返回带证明材料的 `VerifiedExternalIdentity`，其中可信邮箱声明须包括来源、上游 subject、本次认证时间和验证方式，不能从展示资料的 `emailVerified` 布尔值直接推断；Driver 不能直接写 Auth 数据库、合并 `ClientUser`、设置平台 Cookie 或签发平台 token。

已审核的本地包在部署时注册并加入 allowlist。控制台只能选择已部署能力，不能动态下载执行任意 npm 包。私有协议可用现有受服务身份和 grant 约束的 remote-provider；若它要支持跳转／验证码，需扩展并验证该通用 Driver 契约，不绕过平台事务和回调边界。默认 UI 仅渲染已安装的通用 Interaction；特殊交互由项目注入经审核的 UI Renderer。发布检查按目标应用声明的 Renderer 能力确认它能展示该路径，不能由一个项目缺少 Renderer 推断其它项目也不可用。

## 9. 身份、安全与会话语义

每条上游路径的外部身份继续以 `(identityDomainId, connectionId, issuer, subject)` 唯一定位，保留登录路径和审计来源。同时增加独立的**规范身份映射**：仅当适配器能证明本次登录确实通过 Google，且能提供经可信来源核实的 Google `iss + sub` 时，归一为 `(identityDomainId, https://accounts.google.com, googleSub)`。Google 官方说明 `sub` 在账号生命周期内稳定，邮箱可能变化，不能用邮箱替代。[Google OIDC ID Token 说明](https://developers.google.com/identity/openid-connect/reference)。

### 9.1 可配置账号归属键

一个 `ClientUser.userId` 是唯一的内部主键；邮箱、手机号、用户名是这个用户的登录别名。身份目录的归属 Policy 可以同时开启邮箱和手机号的**候选匹配**，并分别配置接受哪些供应商的何种证明。它不把邮箱／手机号升格为两个数据库主键，也不要求每位用户同时填写三项。用户名限定在本平台的命名空间内，不凭其它供应商返回的同名字符串自动关联。

新建 Realm 不强制要求手机号；管理员可在短信真实可用时选择手机优先，或将手机仅作联系资料，后者不进入账号标识索引。即使手机 OTP 是某项目的主要登录入口，号码换主也不能触发跨 Provider 静默合并或由另一已认证用户抢占旧账号标识；但 OTP 单因素登录无法识别号码换主，必须由 Realm 风险策略决定是否接受该风险及何时追加验证。详见[数据关系与 Realm 策略](../../../AUTH_ACCOUNT_IDENTIFIER_MODEL.md)。

推荐初始 Policy：Google 的规范 `sub` 允许在证明充分时自动关联；邮箱同值命中现有用户时，可信自动关联清单初始为空，后续只有真实回调验收通过的 Connection、旧账号正式已验证的邮箱和符合 Domain 准入条件的目标账号同时满足要求，才可自动绑定新身份。其他情况进入 `link_required`；对已有独立凭据的旧账号，需证明另一已绑定登录方式，单纯向同一邮箱发 OTP 不足以排除邮箱换主。未验证邮箱预占不得成为归属目标，也不能保留可进入新归属账号的旧密码。Auth0 Google 与未来 Supabase Microsoft 可在符合这些条件时归属同一用户，但 Microsoft 邮箱证明需核对本次来源，不能只信普通 `email` claim 或现有 Supabase access token 的 `email_verified`；[Supabase 建议 Azure 配置 `xms_edov`](https://supabase.com/docs/guides/auth/social-login/auth-azure)。手机号同值命中现有用户时要求本平台当前短信验证，并要求已有账号的其它已绑定认证因子或人工恢复流程，不能仅凭历史 `phone_verified` 标志取得旧账号。手机号可能被回收或换卡，当前短信只证明此刻能接收消息。[Supabase 自动关联的验证前提](https://supabase.com/docs/guides/auth/auth-identity-linking)、[NIST 对短信和换号风险的说明](https://pages.nist.gov/800-63-4/sp800-63b/authenticators/)。

平台为每个 Identity Domain 保存类似以下安全 Policy；具体可信供应商清单与验证新鲜度由管理员管理，调整时记录影响和版本。用户可以选择首选展示／联系方式，不能自行放宽账号归属证明门槛：

```json
{
  "matchBy": ["google_sub", "email", "phone"],
  "emailLink": { "mode": "challenge", "trustedAutoLinkSources": [] },
  "phoneLink": { "mode": "fresh-platform-otp-and-existing-account-proof" },
  "onConflict": "manual-review"
}
```

`matchBy` 只决定查找候选。管理员仅在某 Connection 的真实回调已核实邮箱证明、理解邮箱换主的残余风险后，才可将它加入 `trustedAutoLinkSources` 并把 `mode` 改为 `verified-auto-or-challenge`；Domain 的安全底线仍应排除未验证预占、已有冲突和要求旧账号独立证明的场景。完整登录结果仍必须来自已验证的 Provider 事务，邮箱或手机号的证明必须绑定本次请求与可信发行方；不能直接接受前端传入的“已验证”标志或用户可编辑 metadata。公开错误不透露邮箱／手机号是否已存在。详细裁决矩阵见[账号标识技术设计](../../../AUTH_ACCOUNT_IDENTIFIER_MODEL.md)。

### 9.2 归属顺序与冲突

1. 先查 `(domain, connection, issuer, subject)` 的准确外部身份；命中则返回其 `ClientUser`，只更新已核验的资料，不因 Provider 返回新的邮箱／手机号改绑账号。
2. 新外部身份若具备合格 Google `iss + sub`，优先查规范身份；命中则绑定到该用户。若邮箱／手机号别名却属于另一用户，登录仍以强证明的规范身份为准，但不占用冲突别名，并记录待解决冲突。
3. 没有规范身份命中时，对本 Domain 已开启的邮箱和手机号分别查已验证的账号别名，执行相应证明策略。新 Provider 的同邮箱身份若取得当前可信证明且匹配唯一已绑定邮箱，可直接映射其 `userId`；证据不足时返回 `link_required` 并保持事务待完成，不先创建第二个正式邮箱归属。邮箱和手机都指向同一用户时仍需满足各自门槛；两者指向不同用户，或外部身份已归属另一用户时停止自动归属，不能悄悄合并业务数据。
4. 没有可接受的归属证据时创建新用户。用户之后可在已登录状态下，分别证明当前账号与目标标识／外部身份，完成显式绑定。规范 Google 键和账号别名键都建立唯一约束，创建与关联在同一事务内处理并发首次登录。

规范身份的前提是**本次认证的 Google 来源证明**，不是“该上游用户曾关联过 Google”。Auth0 适配器需核实被强制选择的 Google Social Connection 和当前认证身份；Supabase 适配器需核实本次 `provider=google` 的事务及其 Google Identity `provider_id`，不能只读 Supabase 用户 UUID、用户可编辑 metadata 或整个已关联身份列表。Auth0 和 Supabase 分别提供上游身份资料，但其字段能否作为同一个 Google `sub`，必须在真实双路径回调中与直连 Google 的已验证 ID Token 对照验收。[Auth0 Identity 资料](https://auth0.com/docs/manage-users/user-accounts/user-profiles)、[Supabase Identity 字段](https://supabase.com/docs/guides/auth/identities)。

无法取得可靠原始 Google `sub`、来源不匹配或准确外部身份与规范身份互相冲突时，不做 Google 规范身份自动关联；由已登录用户分别认证两条路径，或由管理员在审计下处理。邮箱和手机号可以成为同一用户的登录别名，但字符串相等本身只产生候选，不构成账号所有权证明。

每个事务把所选 Connection、Realm、配置版本、state／nonce／PKCE 与动作绑定，回调时再次校验该路径仍被允许；过期、重放和错误供应商回调均拒绝。密码、OTP、邮件链接和 Provider token 不出现在 SDK 事件、跨标签消息、操作日志或公开配置。登录失败不跨供应商自动重试，以免泄漏凭据、绕过限流或误认不同身份。

“暂停新登录”与“撤销现有会话”分开实施：前者停止发现和 begin，也拒绝尚未完成的登录回调；既有有效会话仍按原策略续期。后者显式按 Realm＋Connection 撤销会话并阻断验证。当前 Session 验证与绑定启停的关系需要按该语义调整并测试。对已签发的供应商受限会话，平台会话有效期不能超出已验证的上游凭据有效期；首阶段不持久化上游 refresh token，需要更长会话时另设计受保护的服务端续期机制。

## 10. 实施顺序与验收

1. **统一模型**：补安全公开描述、逐路径就绪与 Realm 发布操作；将本地登录标识统一迁入 Domain 级账号别名、增加可配置归属 Policy 与 Google 规范身份映射；把 SDK／默认 UI 改成完整方法列表；迁移当前调用方、文档和测试，不保留仅为旧形状服务的兼容层。
2. **Auth0 路径**：Google 与托管邮箱密码先接入；核验登录 Application、具体 Connection、回调、状态开关和端到端平台 Cookie。
3. **Supabase 路径**：Google PKCE 与邮箱密码接入；完成固定 Project 验证、服务端代码／密码交换和平台身份映射。
4. **邮件无密码**：按供应商分别接 OTP／邮件链接；确认邮件投递、模板、回跳、注册策略、一次性消费与滥用防护后再发布。平台自有 OTP 另待投递基础设施。
5. **扩展示例与交付门禁**：用一个非内置供应商验证 Adapter／Driver／Renderer 契约；在 SQLite、MySQL 和修复 CLI 后的 PostgreSQL 备份环境检查统一 TypeORM 迁移。

验收矩阵必须覆盖：两条 Google 同时开放、仅一条开放、均关闭；多条邮箱密码与 OTP 路径并存；密码路径仅开放邮箱、仅开放用户名等不同 `identifierKinds` 子集；一个用户绑定用户名、邮箱、手机号后分别登录仍得到同一 `userId`；指定 Connection、排序和无歧义默认选择；配置缺失／上游关闭／检查过期；管理开关生效及跨 Realm 影响；暂停与撤销两种会话策略；同一 Google `sub` 经直连、Auth0、Supabase 进入同一平台用户；缺少可信 Google `sub`、上游关联历史但本次不是 Google、规范身份冲突时拒绝自动关联；邮箱匹配与手机号匹配分别命中同一用户、不同用户、未验证值、被回收手机号和并发首次登录；注册关闭时上游不自动建用户；SSR、跨标签、移动端适配边界及浏览器不持有上游 token。每条真实供应商流程须完成真实回调验收，模拟 fixture 不能代替。

## 参考资料

- [Auth0 Universal Login](https://auth0.com/docs/authenticate/login/auth0-universal-login)、[Resource Owner Password Flow 限制](https://auth0.com/docs/get-started/authentication-and-authorization-flow/resource-owner-password-flow)、[Connection–Client 管理接口迁移](https://auth0.com/docs/troubleshoot/product-lifecycle/deprecations-and-migrations/migrate-dedicated-connection-endpoints)。
- [Supabase Google](https://supabase.com/docs/guides/auth/social-login/auth-google)、[邮箱密码](https://supabase.com/docs/guides/auth/passwords)、[邮箱验证码／邮件链接](https://supabase.com/docs/guides/auth/auth-email-passwordless)、[Auth 配置读取](https://supabase.com/docs/reference/api/v1-get-auth-service-config)。
- [Google `sub` 与邮箱的身份语义](https://developers.google.com/identity/openid-connect/reference)、[Auth0 User Identities](https://auth0.com/docs/manage-users/user-accounts/user-profiles)、[Supabase Identities](https://supabase.com/docs/guides/auth/identities)。
- [Supabase 已验证邮箱自动关联的条件](https://supabase.com/docs/guides/auth/auth-identity-linking)、[NIST 对短信及手机号绑定的风险说明](https://pages.nist.gov/800-63-4/sp800-63b/authenticators/)。
- 仓库当前实现：[Auth 架构](../../../AUTH_ARCHITECTURE.md)、`packages/auth-provider-contract`、`packages/optimus-api/src/system/client-auth`、`packages/auth-sdk`、`packages/auth-ui`。

## 可视化架构图

- [多供应商 Auth 目标架构图](../../../../.birdview/auth-multi-provider-target.html)：Birdview 可交互页面，虚线与问号表示规划路径或未验收上游；点击节点或连线可查看仓库证据与设计依据。
- [当前 Auth 事实图](../../../../.birdview/auth-current-20260928.html)：已实现模块的独立快照；目标图不代表这些新路径已经交付。
