# Auth 账号标识与跨供应商归属技术设计

> 目标数据关系及分阶段实现。Domain 级唯一表、待验证 claim、绑定生命周期、可信邮箱候选和 Domain Policy 已落地；真实 Google Social/Microsoft 邮箱证明与短信投递仍待验收。总览见[多供应商 Auth 目标架构图](../.birdview/auth-multi-provider-target.html)及 [RCAM 模型定义](AUTH_RCAM_MODEL.md)；当前实现见[现状架构](AUTH_ARCHITECTURE.md)。

## 1. 唯一性的准确含义

`ClientUser.userId` 是永久的内部账号 ID。邮箱和手机号是**当前可用于登录的账号标识**：在一个 Identity Domain 内，一个已绑定的邮箱至多指向一个 `ClientUser`，一个已绑定的手机号也至多指向一个 `ClientUser`。一个用户可以同时拥有邮箱、手机号、用户名和多条外部身份，也可以只拥有其中一部分。

这里没有“一个自然人只能有一个邮箱或一个平台账号”的约束：一个账号可以绑定多个已验证邮箱，一个人也可以持有多个邮箱或多个平台账号。数据库只保证**同一 Domain 中每个当前已验证邮箱至多归属一个账号**；未经验证的邮箱声明不算归属，即使多个账号的展示资料都出现这个字符串。跨 Provider 关联判断的是能否把一条新外部身份安全地绑定到某个 `userId`，不推断自然人身份。

这项唯一约束不证明号码永远属于同一个自然人。号码可能被回收、转移或由多人共同使用；邮箱也会失效或换主。Identity Domain 决定账号共享边界：多个 Realm 共用一个 Domain 时共用标识归属，独立 Domain 可以各自使用同一个号码。Realm 的登录方式开关不改变 Domain 内的归属事实。

**“手机号可登录”与“用手机号自动合并跨 Provider 账号”是两项独立能力。** 前者查找一个已绑定账号并验证该路径要求的凭据；后者需要证明新身份与旧账号确属同一人。仅收到短信、或上游资料出现相同号码，都不能把一个已有账号交给新的外部身份。

必须承认的边界：若某 Realm 允许**仅凭短信 OTP 登录已有账号**，号码回收后，新持有人收到 OTP 就可能进入旧账号；服务器无法从这条短信判断是否换主。唯一索引只防止两个账号同时正式占有这个号码，不能阻止这一类接管。需要更高保障的项目应要求另一项已绑定凭据或在敏感操作前追加验证；手机 OTP 单因素模式需要明确接受这项风险并提供其它恢复、通知和争议渠道。

## 2. 数据关系

```mermaid
erDiagram
    CLIENT_USER ||--o{ ACCOUNT_IDENTIFIER : owns
    CLIENT_USER ||--o{ EXTERNAL_IDENTITY : owns
    CLIENT_USER ||--o{ CANONICAL_IDENTITY : owns
    IDENTITY_DOMAIN ||--o{ ACCOUNT_IDENTIFIER : scopes
    IDENTITY_DOMAIN ||--o{ EXTERNAL_IDENTITY : scopes
    IDENTITY_DOMAIN ||--o{ CANONICAL_IDENTITY : scopes
    AUTH_CONNECTION ||--o{ EXTERNAL_IDENTITY : authenticates

    CLIENT_USER {
      bigint user_id PK
    }
    IDENTITY_DOMAIN {
      bigint identity_domain_id PK
    }
    ACCOUNT_IDENTIFIER {
      bigint identifier_id PK
      bigint identity_domain_id FK
      bigint user_id FK
      string kind "email | phone | username"
      string lookup_digest "HMAC of canonical value"
      datetime verified_at
    }
    EXTERNAL_IDENTITY {
      bigint identity_domain_id FK
      bigint connection_id FK
      bigint user_id FK
      string issuer
      string subject
    }
    CANONICAL_IDENTITY {
      bigint identity_domain_id FK
      bigint user_id FK
      string canonical_issuer
      string canonical_subject
    }
```

| 约束 | 保证什么 | 不保证什么 |
|---|---|---|
| `ClientUser.userId` 主键 | 业务数据始终引用稳定账号 | 用户只能有一种登录方式 |
| `UNIQUE(identity_domain_id, kind, lookup_digest)` | 当前已绑定的同一邮箱／手机号／用户名只有一个归属用户；**不含 `connection_id`** | 同一号码永远属于同一自然人 |
| `UNIQUE(identity_domain_id, connection_id, issuer, subject)` | 一条已验证 Provider 身份不会指向两个用户 | 不同 Provider 的相同邮箱自动属于同一用户 |
| `UNIQUE(identity_domain_id, canonical_issuer, canonical_subject)` | 经可信证明的同一 Google `iss + sub` 跨路径只归属一个用户 | Auth0／Supabase 的内部用户 ID 等于 Google `sub` |

`op_auth_account_identifier` 只保存**当前正式绑定、可用于账号查找的标识**。待验证的邮箱／手机号属于有过期时间的一次性 claim/challenge，不抢占正式唯一键；解除绑定后，当前映射退出查找表，历史归属留在不可用于登录的审计记录。一个标识绑定到同一用户多种认证方式时也只存一条账号映射，密码、OTP、邮件链接等方式引用它，不为每个 Connection 复制归属行。

一组目标记录可以这样理解（摘要值仅用明文示意，实际存储为带密钥摘要）：

| 表 | 核心键 → 归属 | 含义 |
|---|---|---|
| `op_biz_client_user` | `user_id = 42` | 唯一业务账号，业务数据始终引用 42 |
| `op_auth_realm` | `realm-a → shared-domain`、`realm-b → shared-domain` | 管理员自行创建两个入口，并选择共享身份域；名称只是示例 |
| `op_auth_account_identifier` | `(shared-domain, email, alice@example.com) → 42` | 邮箱是 42 的当前登录别名 |
| `op_auth_account_identifier` | `(shared-domain, phone, +8613800000000) → 42` | 手机是 42 的另一登录别名 |
| `op_auth_external_identity` | `(shared-domain, auth0-google, auth0-issuer, auth0-sub) → 42` | Auth0 路径的上游账号映射 |
| `op_auth_external_identity` | `(shared-domain, supabase-google, supabase-issuer, supabase-sub) → 42` | Supabase 路径的上游账号映射 |
| `op_auth_canonical_identity` | `(shared-domain, Google issuer, Google sub) → 42` | 两条 Google 路径**本次均能证明原始 Google `sub`**时才建立 |
| `op_auth_session` | `(realm-a, phone-otp, 42)`、`(realm-b, auth0-google, 42)` | 两个 Realm 分别签发并审计平台会话；资源权限仍按 Realm／强度判断 |

因此唯一索引只能保证每条**已证明的键**至多指向一个用户；是否把两条不同 Provider 身份绑定到同一平台账号，还需要满足规范身份或账号绑定规则。不同邮箱的两条身份不会因为推测由同一自然人持有就自动合并；相同邮箱字符串也不足以单独授予旧账号会话。

入库前邮箱按明确的产品规则规范化；不擅自去掉 `+tag` 或 Gmail 点号。手机号要求带国家码并规范化为 E.164。查找值使用带密钥的确定性摘要，展示值加密保存；摘要密钥轮换必须有受控的重算、去重和唯一性复核，不能让新旧版本摘要并存时绕过唯一约束。一个标识的 `kind` 始终明确，邮箱字符串与手机号字符串不会互相比较。

[Google 的 OIDC 参考](https://developers.google.com/identity/openid-connect/reference)明确以不变的 `sub` 作为账号标识，并说明邮箱可能变化且不一定唯一；因此当前 Google 规范身份只使用已验证的原始 `iss + sub`。邮箱即使带有 `email_verified`，仍需按 Identity Domain 的可信来源和旧账号准入策略单独判断。对于 Microsoft，[Supabase 的 Azure 指南](https://supabase.com/docs/guides/auth/social-login/auth-azure)建议配置并核实 `xms_edov`；现有 Supabase access token Driver 尚未取得该原始证明，不开放跨账号邮箱自动关联。

当前实现已用 [`AuthAccountIdentifierEntity`](../packages/optimus-api/src/system/client-auth/entities/auth-account-identifier.entity.ts) 建立 Domain 级唯一归属；用户名密码注册和查找已切换到它。邮箱／手机号有短期一次性 claim、服务端验证码核对和事务式绑定入口；待验证记录只在 Auth 原子状态存储中，正式绑定时写带密钥摘要和 AES-GCM 加密展示值。SMTP 可由部署者显式配置，短信 Sender 尚未安装，未就绪通道返回不可用。身份目录按准确身份、可信 Google 原始 `iss + sub`、Domain Policy 认可的邮箱／手机号候选顺序解析；同邮箱自动关联默认关闭，管理员启用后仍需新旧证明和旧账号独立凭据门槛。

## 3. 新身份进入平台时如何选择用户

1. Provider Adapter 验证本次认证并交付带来源证明的身份；前端提交的 `verified` 字段和可编辑资料不参与裁决。
2. 先查准确的 `(domain, connection, issuer, subject)` 外部身份；已绑定则返回其 `userId`。
3. 如本次能核实原始 Google `iss + sub`，查 Domain 级规范身份；命中可绑定新的 Provider 路径。同名邮箱或手机号若属于另一用户，保留冲突，不转移标识。
4. 分别查已绑定的邮箱、手机号。命中只是候选；按该 Domain 的证明 Policy 验证本次来源、当前控制权和旧账号证明。用户名只在本地命名空间内参与查找。
5. 无合格匹配时创建新 `ClientUser`；如某标识已被占用则不能同时把它绑定给新用户。创建账号、关联外部身份和写入标识在同一事务中，以数据库唯一约束处理并发竞态。

| 邮箱候选 | 手机候选 | 处理 |
|---|---|---|
| 无 | 无 | 按注册 Policy 创建新用户；标识分别验证后绑定 |
| 用户 A | 无 | 完成邮箱归属证明后关联 A；手机验证后再绑定 |
| 无 | 用户 A | 完成手机号归属证明和旧账号证明后关联 A；邮箱另行验证 |
| 用户 A | 用户 A | 两项证明均满足后关联 A |
| 用户 A | 用户 B | 标记冲突，停止自动关联；不合并 A/B 业务数据 |

### 不同 Provider 使用同一邮箱

目标支持这类归属：用户先通过 Auth0 Google 登录并把已验证邮箱 E 绑定到 `userId = 42`；之后通过 Supabase Microsoft 登录，若本次认证的邮箱也为 E，且两条路径的邮箱证明均满足该 Identity Domain 的可信自动关联 Policy，则新的 Microsoft 外部身份直接映射到 `userId = 42`。上游的 Google `sub`、Microsoft `sub` 可以不同；平台复用的是经过证明的**邮箱别名归属**，不是把两种上游 ID 当作相同。

Microsoft `email` claim 可能来自未验证的域，Supabase 的 [Azure 登录指南](https://supabase.com/docs/guides/auth/social-login/auth-azure)建议配置 `xms_edov` 来核实域所有权；[Microsoft 也明确提醒](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference)普通 email claim 可变化且不能直接用于用户识别。Auth0 Google 路径需证明本次确实走 Google Social Connection，并取得该身份的经验证邮箱。现有 Supabase JWKS Driver 只读 Supabase access token 的 `email_verified`，没有携带本次 Microsoft 原始 `xms_edov` 证明；所以当前代码不能宣称完成这条自动关联。

目标 `VerifiedExternalIdentity` 应把邮箱作为独立的受验证声明交付：规范化值、源 Provider／Connection、上游 subject、本次认证时间、验证方式和安全证据引用。`profile.email`、单独的 `emailVerified` 布尔值或用户可编辑 metadata 只用于展示，不能直接写入邮箱归属索引或触发自动关联。身份目录在同一事务内写新 `ExternalIdentity → userId`、更新当前邮箱归属证明与审计；浏览器不接收上游 token 或原始证明材料。

平台提供“可信已验证邮箱自动关联”的可配置能力；新 Identity Domain 的可信自动关联清单初始为空。只有目标邮箱早已正式验证并唯一归属、新 Provider 的**本次**邮箱证明经过适配器核实、该 Connection 被管理员列为可信，且目标账号满足 Domain 自动关联准入条件时，才直接绑定。其余命中返回 `link_required`；对于已有独立凭据或需要保护的旧账号，再认证必须使用**独立于该邮箱**的旧登录方式或受审计的恢复流程。再次向同一邮箱发送 OTP，只能证明目前控制邮箱，不能证明是旧账号原持有人。[Supabase 也支持已验证同邮箱身份的自动关联，同时指出未验证邮箱的预注册接管风险。](https://supabase.com/docs/guides/auth/auth-identity-linking)

| 情况 | 平台裁决 |
|---|---|
| 旧账号只预填 E、从未验证，却已有密码等凭据 | E 不属于旧账号的正式邮箱别名；不得把后来证明 E 的身份接入该旧账号。未验证凭据继续受限或清除占用，真正邮箱持有人按独立注册／恢复流程处理，避免预占账号接管。 |
| 旧账号正式验证 E，新 Provider 本次也可信地证明 E，Domain 明确允许自动关联且目标账号符合准入条件 | 在一笔事务中把新外部身份绑定旧 `userId`，记录证明与审计；不创建第二个用户。自动模式仍接受邮箱换主的残余风险，不能宣称证明了“同一个自然人”。 |
| E 命中旧账号，但新证明不足、旧账号要求更强保证或出现换主风险 | 返回短期 `link_required`；要求旧账号的另一已绑定凭据，或受审计的恢复流程。验证完成前不签发旧账号会话，不创建第二个正式 E 归属。 |
| 新外部身份已经指向用户 B，而 E 指向用户 A | 保持各自映射，记录冲突；必须分别证明 A/B 并制定业务数据迁移方案，不能只更新外键或静默合并。 |

这套规则防止未验证邮箱预占与未经证明的冒用；**无法仅凭同邮箱证明消除邮箱换主风险**。允许自动关联的 Identity Domain 必须接受这一剩余风险，或对已建立账号使用旧凭据再认证。管理员关闭某条来源的可信资格后，后续新绑定停止自动关联；已绑定身份要按审计结果单独撤销，不仅修改配置开关。公开响应不暴露候选账号是否存在。

手机号即使有当前短信 OTP，跨 Provider 关联仍要求旧账号的其它已绑定凭据或受审计的恢复流程。号码已绑定用户 A，而已认证为 B 的申请者声称号码换主时，默认拒绝把号码转移给 B；走号码争议与解除绑定流程。若 B 直接走 A 的手机 OTP 单因素登录，系统无法可靠识别换主，须按该 Realm 的风险策略执行登录或追加验证。公开错误不得泄露某邮箱或手机号是否存在。

## 4. 管理员自定义 Realm 策略

**每个 Realm 可选择公开哪些登录路径，Identity Domain 统一执行归属和证明规则**。手机号是否用于注册、登录或仅作为联系方式分别配置；请求来源不改变数据库唯一性。若多个 Realm 共享 Domain，新的 Realm Policy 不得削弱已有账号的绑定证明门槛。

| 产品配置 | 适用场景 | 账号规则 |
|---|---|---|
| 不启用手机认证 | 项目只使用邮箱、Google 或其它已就绪方式 | 不要求用户有手机；公开配置不出现手机登录入口 |
| 手机优先 | 项目选择以短信登录为主要入口 | 可公开手机 OTP 并把它排在前面；允许手机作为唯一已绑定登录标识，但 OTP 单因素无法识别号码换主，须接受此风险、提供第二种恢复方式并对敏感操作追加验证 |
| 手机仅作联系资料 | 不提供手机认证的项目 | 资料号码不进入登录标识表，也不用于跨 Provider 账号归属；是否允许重复由业务域决定 |

管理员可为各 Realm 配置短信投递、允许的国家码范围、成本和限流；投递未就绪时 `public-config` 不宣称 phone OTP 可用。高风险操作、找回和号码换绑可以要求重新认证或第二因素。已绑定号码不能因另一位**已登录且身份不同的用户**收到新短信就从旧账号转移；若只知道手机号和 OTP，则无法判定持有人是否已改变。

### 多个 Realm 由管理员自行创建和关联

现有 `AuthRealm` 已通过 `identityDomainId` 指向用户目录，`AuthSession` 也保存 `realmId`。管理员可按项目需要创建任意数量和名称的 Realm，并在创建／配置时选择 Identity Domain。Realm 级策略负责可用方式、短信就绪、登录强度、注册和恢复体验；Domain 级策略负责账号别名唯一性、可信来源与跨 Provider 归属底线。共享 Domain 时，任何一个 Realm 都不能降低该 Domain 的归属证明门槛。

```mermaid
flowchart LR
  REALM_A[管理员创建 Realm A<br/>自定义登录方式] --> D[管理员选择的<br/>Identity Domain]
  REALM_B[管理员创建 Realm B<br/>自定义登录方式] --> D
  D --> U[ClientUser.userId]
  D --> ALIASES[邮箱／手机／用户名<br/>当前唯一归属]
  D --> E[各 Provider 外部身份<br/>可信 Google 规范身份]
```

| 拓扑 | 数据关系 | 适用情形 |
|---|---|---|
| `realm-a → shared-domain ← realm-b` | 两个入口共用 `userId` 与账号别名唯一约束，登录方式和顺序可分别配置 | 希望多个入口共享同一个平台账号 |
| `realm-a → domain-a`；`realm-b → domain-b` | 邮箱／手机号分别在各自 Domain 唯一，同值可指向不同账号；跨 Domain 不自动关联 | 业务明确要求独立用户目录和恢复流程 |

**Realm 分开并不自动隔离业务数据。** 当前会话记录 Realm，但通用 access-token 校验按 token 自带的 Realm 验证有效性，没有接收“目标业务资源允许哪个 Realm”的参数。若某 Realm 的手机 OTP 单因素登录可进入共享账号，业务资源必须显式检查允许的 Realm 与所需认证强度；要做到不同项目的数据隔离，还须在业务授权中核对 Domain／租户范围。目标实现应增加这条授权边界及场景验收，不能仅凭两个登录页面推断安全隔离。

## 5. 外部产品与安全依据

- [Clerk User 模型](https://clerk.com/docs/reference/clerkjs/user)允许用户有邮箱、手机号和外部账号；[创建用户接口](https://clerk.com/docs/reference/backend/user/create-user)规定手机号在实例内唯一。
- [Amazon Cognito alias](https://docs.aws.amazon.com/cognito/latest/developerguide/user-pool-settings-attributes.html)把已验证邮箱和手机号作为用户池内的唯一登录别名，并提供显式号码转移机制。我们选择**不自动转移**，以降低旧账号被号码换主接管的风险。
- [Supabase 用户与身份](https://supabase.com/docs/guides/auth/users)使用稳定用户 ID 和可选的邮箱／手机／第三方身份；[身份关联](https://supabase.com/docs/guides/auth/auth-identity-linking)要求处理邮箱验证和关联风险。
- [Firebase 手机登录指南](https://firebase.google.com/docs/auth/web/phone-auth)明确提醒号码控制权可转移，建议与其它更安全的登录方式并用。[NIST SP 800-63B](https://pages.nist.gov/800-63-4/sp800-63b/authenticators/)将电话网络验证码列为受限认证方式，并建议提供替代方式、考虑换卡和携号转网信号。

这些产品证明“手机号作为当前唯一登录别名”是可行的实现选择；它们没有证明手机号是永久稳定的自然人主键。项目可以按用户群选择手机优先体验，也可以不开放手机登录；实际方式由管理员配置，并保留适合该项目的恢复入口。
