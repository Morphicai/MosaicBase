# 两次使用不同登录方式的账号归属流程（讨论草案）

> 这是边界场景讨论图；账号归属顺序、默认待补验证、短期主动关联与 Domain Policy 已进入 `auth-account-identifier-ownership` OpenSpec 和当前实现，Microsoft 原始证明仍未通过真实验收。这里的“微软未认证”指 Microsoft OAuth 本身成功、但其返回的**邮箱没有可靠的验证证明**；若 OAuth 本身失败，流程在 Provider 验证阶段结束。以下例子均假设两个 Realm 使用同一个 Identity Domain，邮箱规范化后同为 E。图中采用默认严格的首次注册策略：新外部身份只有未验证邮箱、又无其它合格归属证据时，先停在短期待完成状态，不创建完整 `ClientUser` 或业务会话。这不用于保证一个自然人只有一个账号。

## 数据关系

| 数据 | 关系与约束 |
|---|---|
| `IdentityDomain` | 账号归属范围；多个 Realm 可以指向同一个 Domain |
| `Realm` | 管理员配置的登录入口；每个 Realm 指向一个 Domain，并发布若干 Connection |
| `ClientUser` | 业务用户，稳定主键 `userId`；登录路径和邮箱变化时不改主键 |
| `DomainUser`（建议增加） | `(domainId, userId)` 成员关系；若不同 Domain 必须是独立账号，需要让一个 `userId` 只能归属一个 Domain，并让后续身份映射引用这个关系。当前表结构尚未强制这一点 |
| `Connection` | 一条具体路径，例如 Auth0 Google 或 Supabase Microsoft |
| `ExternalIdentity` | 唯一 `(domainId, connectionId, issuer, subject) → userId`；每个上游账号各存一条 |
| `AccountIdentifier` | **当前已验证**的邮箱／手机／用户名；唯一 `(domainId, kind, lookupDigest) → userId`，不含 Connection |
| `CanonicalIdentity` | 只有多个路径可核实同一原始 Google `iss + sub` 等规范身份时才使用；Google 与 Microsoft 同邮箱不走此键 |
| `AuthTransaction` / `PendingEnrollment` | 暂存短期登录、关联或待验证注册状态；新身份只有未验证邮箱时也暂存在这里，不建立正式外部身份归属或 `AccountIdentifier` |
| `PlatformSession` | 归属确定后由平台签发，记录用户、Realm、Connection 和认证方式 |

关系的中心是 `ClientUser.userId`。例如两条外部身份成功关联后的状态：

```text
Domain D ── Realm R1、R2
        └── ClientUser U1
            ├── AccountIdentifier: email E（已验证）
            ├── ExternalIdentity: Auth0 Google issuer + subject
            ├── ExternalIdentity: Supabase Microsoft issuer + subject
            └── PlatformSession: 每次登录分别签发，均指向 U1
```

Provider 验证成功只证明某个 `issuer + subject` 已登录；**邮箱是否已验证**和**能否归属已有平台账号**是后续两个独立判断。`profile.email` 可以用于展示或内部候选查找，不能凭字符串相同签发已有账号会话。

## 1. 已验证 Google → 邮箱未验证的 Microsoft

```mermaid
flowchart TD
  G1["第 1 次：Google 登录成功，邮箱 E 的证明可信"] --> G2["创建 U1；保存 Google ExternalIdentity；正式绑定 E → U1"]
  G2 --> M1["第 2 次：Microsoft OAuth 成功，但邮箱 E 未可靠验证"]
  M1 --> M2["只得到 Microsoft issuer + subject；E 是未验证声明"]
  M2 --> Q{"用户能否再次证明旧 Google 账号？"}
  Q -->|能| LINK["同一短期关联事务内把 Microsoft ExternalIdentity 绑定 U1；E 仍由原证明持有"]
  LINK --> S1["签发 U1 平台会话；以后 Microsoft 登录可按准确外部身份直接找到 U1"]
  Q -->|不能或放弃| HOLD["保持待完成／过期；不创建 U2，不绑定 E，也不签发业务会话"]
```

第二次的 Microsoft 邮箱未验证，因此即使它写着 E，也不能仅靠 E 取得 U1。若用户用旧 Google 方式证明 U1，并且 Microsoft OAuth 已证明新身份，则可以绑定两个身份；Microsoft 的 E 本身仍保持未验证。若没有旧账号证明，保持短期待完成状态；到期后重新发起 Microsoft 登录。对外响应应避免暴露 E 是否已有归属。

## 2. 邮箱未验证的 Microsoft → 已验证 Google

```mermaid
flowchart TD
  M1["第 1 次：Microsoft OAuth 成功，声称邮箱 E，但邮箱未可靠验证"] --> M2["保存短期待完成身份；不创建 U1，也不占正式邮箱别名"]
  M2 --> G1["第 2 次：Google 登录成功，可信地验证邮箱 E"]
  G1 --> NEW["创建 U1 + Google ExternalIdentity + 已验证别名 E；签发 U1 会话"]
  NEW --> Q{"还要绑定 Microsoft 登录吗？"}
  Q -->|要，重新认证 Microsoft 并完成证明| LINK["按 Domain Policy 关联 Microsoft 身份 → U1；以后两种登录均返回 U1"]
  Q -->|暂不| HOLD["保留 U1；旧短期事务到期作废，不产生第二个用户"]
```

这样第 1 次不会生成业务账号，Google 登录只创建一个 U1。Microsoft 后续验证 E 时，重新完成 Microsoft 登录；若 U1 的已验证邮箱 E 是唯一候选，按 Domain Policy 进行可信自动关联或证明 U1 的旧登录方式后绑定。短期事务过期后必须重新认证 Microsoft，不能复用旧结果。历史上如果已经允许未验证邮箱的 Microsoft 身份创建 U2，仍需按第 4 节处理已有账号冲突。

## 3. 未验证的邮箱注册 → 已验证 Google

这里的“未验证邮箱”指用户在平台邮箱密码注册时输入 E，但尚未完成平台邮件验证。推荐的目标流程在验证前只保留短期待验证注册，不让 E 成为正式账号别名：

```mermaid
flowchart TD
  P1["第 1 次：提交邮箱 E 与密码，邮件验证未完成"] --> P2["保存 PendingEnrollment；不建立正式 E 别名，不开放 E 的密码登录"]
  P2 --> G1["第 2 次：Google 登录成功，可信地验证 E"]
  G1 --> G2["待验证注册不算 E 的现有归属；创建 U1 + Google ExternalIdentity + 正式 E 别名"]
  G2 --> CLEAN["原 PendingEnrollment 失效，原待验证密码不得转入 U1"]
  CLEAN --> NEXT["用户若需要密码登录，在 U1 已登录状态下重新设置密码并完成对应验证"]
```

这样即使第 1 次是攻击者预填了受害人的 E 和自己的密码，也不能在受害人用 Google 验证 E 后继续持有 U1 的密码。当前 [`LocalPasswordEnrollmentService`](../packages/optimus-api/src/system/client-auth/providers/local-password-enrollment.service.ts) 会把 `verifiedAt = null` 的邮箱／手机号标识设为可用，和这个目标流程不同；实施前要同步调整注册、登录与迁移逻辑。对已存在的这类旧记录，先盘点、隔离未验证归属，再决定恢复或清理，不能自动并入 Google 用户。

## 4. Microsoft 邮箱后来获得可信验证

“后来验证”需要在**下一次经过平台验证的 Microsoft 登录**或明确的邮箱验证事务中被平台重新核实。Microsoft 控制台或上游资料变化本身不会自动改写平台记录；普通 `email` 或用户可编辑资料仍不够。只有当前事务能证明 E 的归属，才进入以下判断。[Supabase 的 Azure 指南](https://supabase.com/docs/guides/auth/social-login/auth-azure)提醒 Microsoft 可能返回未验证域的邮箱，并建议配置 `xms_edov` 供核实。

```mermaid
flowchart TD
  VERIFY["Microsoft 再次登录或完成验证：平台核实本次邮箱 E 的证明"] --> ID{"该 Microsoft ExternalIdentity 已绑定平台用户吗？"}
  ID -->|已绑定 U1，来自历史或独立注册| OWN{"已验证邮箱 E 当前归属谁？"}
  OWN -->|无人| CLAIM["在事务中建立正式邮箱别名 E → U1；Microsoft 身份仍指向 U1"]
  OWN -->|也是 U1| REFRESH["只更新邮箱证明；Microsoft 身份和 userId 保持不变"]
  OWN -->|另一个用户 U2| CONFLICT["E 仍属于 U2；Microsoft 身份仍属于 U1；记录冲突，不自动合并或改绑"]
  ID -->|正常新流程：尚未绑定| PENDING{"E 是否已属于 Google 用户 U2？"}
  PENDING -->|否| NEW["按注册 Policy 创建或选定用户，并正式绑定 E"]
  PENDING -->|是| PROOF["按 Domain Policy 判断可信自动关联资格；稳妥默认要求证明旧 Google 账号"]
  PROOF -->|证明充分| LINK["把 Microsoft 身份绑定 U2；后续两种登录都返回 U2"]
  PROOF -->|证明不足| HOLD["保留短期待关联状态；不得签发 U2 会话"]
  CONFLICT --> BOTH["若要统一账号：分别证明 U1、U2，再选择保留的 userId 并处理业务数据与会话"]
```

如果 Microsoft 的 `U1` **先验证 E，Google 后登录**：E 尚未被别人正式绑定，就写入 `E → U1`；Google 随后查到 U1，按 Domain Policy 决定可信自动关联或要求用户再证明 Microsoft 账号。最终可以让两条身份都指向 U1。

历史或明确允许独立注册时，仍可能出现另一种顺序：Microsoft 第一次登录已创建 `U1`，Google 第二次登录又创建 `U2` 并取得正式邮箱 E，**之后** Microsoft 才验证 E。准确的 Microsoft 外部身份仍命中 U1，而唯一邮箱别名仍指向 U2。**验证状态改变不会使 U1 自动变成 U2。** 即使操作者控制当前邮箱，也不能证明同时拥有 U1 过去的业务数据；须分别证明两个账号，完成显式合并或保留两个账号并解决邮箱争议。Microsoft 仍可按原准确身份进入 U1，但不能借 E 进入 U2。

推荐的新流程中，Microsoft 在邮箱未验证时只保留短期待完成事务；后续验证 E 时就不会由第一次登录额外产生一个业务账号。此时 E 若已归属 Google 用户 U2，可在满足 Domain 的可信自动关联条件后绑定到 U2；稳妥默认仍要求重新证明旧 Google 账号。短期事务过期时，重新发起 Microsoft 登录，不复用过期身份材料。

## 四条流程共同的裁决顺序

1. 先验证本次 Provider 事务（Connection、state／nonce、签名、issuer、audience、subject）。
2. 先查准确 `ExternalIdentity`；若已绑定，继续归属原 `userId`，不因 Provider 后来验证、改变邮箱而改绑账号。邮箱若已属于另一用户，记录冲突，不把该邮箱加给当前用户。
3. 再查可核实的 `CanonicalIdentity`；仅同一原始身份可命中。
4. 最后查**已验证**的 `AccountIdentifier`。邮箱相同只能产生候选；自动关联须同时满足可信来源、已验证归属和 Domain Policy。默认需要旧账号独立证明；单独再发一封 E 的邮件不能排除邮箱换主。
5. 在一笔数据库事务中写入新身份／别名归属，靠唯一约束挡并发；归属完成前不签发已有用户会话，冲突不静默合并。

**唯一性的边界**：数据库唯一索引保证 E 在同一 Domain 同时最多只有一个正式归属，允许一个账号有多个已验证邮箱，也不限制一个人拥有多个账号。严格的首次注册策略还可以减少“未验证登录 → 已验证登录”产生的账号分叉；它不是邮箱唯一约束本身。若产品允许没有可验证邮箱或其它合格标识的用户立即获得完整业务账号，后来可能出现另一独立账号；两者不会仅凭同一个未验证邮箱字符串自动合并。

待讨论的关键决定：若两个 Realm 选择不同 Identity Domain，是否要求一个 `ClientUser` 严格只属于一个 Domain？本文建议是，并由 `DomainUser` 关系与数据库约束保证，而不是只靠业务代码约定。
