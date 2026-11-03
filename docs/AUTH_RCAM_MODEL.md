# RCAM：Realm–Connection–Account 模型

> RCAM = **Realm–Connection–Account Model**。这是 Optimus Auth 提出的认证与账号归属模型名称，不是已有行业标准，也不是权限控制模型。Domain 级归属、可信 Google 规范身份、按策略的跨 Provider 邮箱候选、一次性旧账号补证、标识生命周期审计、自建 Realm/Domain 与资源会话范围已实施；Supabase 手机 OTP Driver 已实现（fixture 级验收完成）；真实 Google Social/Microsoft 云授权与真实短信投递仍待外部验收。[当前 Auth 事实](AUTH_ARCHITECTURE.md)与[目标架构](history/auth/designs/AUTH_MULTI_PROVIDER_DESIGN.md)应分别阅读。

## 一句话定义

RCAM 用三个核心抽象描述一次登录：**Realm** 决定入口及其 Identity Domain，**Connection** 指定实际执行的供应商与登录方式，**Account** 是最终稳定的 `ClientUser.userId`。外部身份、已验证标识及证明材料连接 Connection 与 Account；平台完成归属后才签发会话。

```mermaid
flowchart LR
  R[Realm 发布的登录路径] --> T[认证事务]
  P[Provider 身份证明] --> T
  T --> M[RCAM 账号归属判定]
  D[Identity Domain 策略] --> M
  X[已绑定外部身份] --> M
  A[当前已验证的邮箱／手机等别名] --> M
  M -->|LINK / CREATE| U[ClientUser.userId]
  M -->|PENDING / CONFLICT / REJECT| H[待补证或冲突处理]
  U --> S[平台会话]
```

## 三个核心抽象及绑定依据

| 核心抽象 | 回答的问题 | 关键关系 |
|---|---|---|
| Realm | 从哪个入口登录？ | 指向 Identity Domain，发布一个或多个 Connection |
| Connection | 用哪条供应商登录路径？ | 对应一次固定的认证事务，验证出上游身份 |
| Account | 这次登录归属哪个平台账号？ | 稳定 `ClientUser.userId`，可绑定多个外部身份及已验证标识 |

模型的主链路是 `Realm → Connection → 已验证身份与证据 → Account → 平台会话`。其中 Identity Domain 是账号归属的**范围**，ExternalIdentity、CanonicalIdentity 与 AccountIdentifier 是**绑定依据**；它们不被省略，只是不作为模型名中的主层级。

## 关联数据

| 对象 | 在模型中的作用 |
|---|---|
| `IdentityDomain` | 归属和唯一约束的作用域；多个 Realm 可按管理员配置共享或分离 |
| `Realm` | 发布登录路径、交互和会话要求；不直接决定跨供应商账号归属 |
| `Connection` | 明确一条 Provider 与认证方式的路径；认证事务固定在该路径 |
| `ClientUser.userId` | 稳定的平台账号 ID，业务数据引用它；不使用邮箱或手机号作为主键 |
| `ExternalIdentity` | `(domain, connection, issuer, subject) → userId`；同一 Provider 身份的再次登录优先命中它 |
| `CanonicalIdentity` | 经适配器证明为同一上游原始身份时，跨路径复用规范键，例如 Google `iss + sub` |
| `AccountIdentifier` | 当前已验证的邮箱／手机号／用户名别名；同一 Domain 的同一个值至多正式归属一个账号，一个账号可有多个不同邮箱 |
| `Evidence` | 本次认证与标识验证的来源、subject、时间和验证方式；资料快照或前端传入的布尔值不构成证据 |
| `DomainPolicy` | 指定哪些证据可用于自动关联、何时需要旧账号再认证、如何处理无法归属的新身份 |

## 判定函数

对一次经过认证的事务，记 `resolve(domain, connection, externalIdentity, evidence, policy)` 的结果为：

| 结果 | 含义 |
|---|---|
| `LINK(userId)` | 证据允许把新路径绑定到已有账号，或准确外部身份本来就属于该账号 |
| `CREATE` | 没有已归属目标且满足注册策略；原子创建 `ClientUser` 和已验证的绑定 |
| `PENDING` | Provider 已认证，但账号归属或标识控制权证明不足；保留有期限的关联／验证事务，不授予候选旧账号权限 |
| `CONFLICT` | 不同已绑定身份或不同标识指向不同用户；保留原归属，进入审计和显式处理 |
| `REJECT` | 认证失败、路径已停用、事务重放或违反不可降低的安全规则 |

判定顺序：**准确外部身份 → 可信规范身份 → 已验证标识候选及 Domain Policy → 创建／待补证／冲突**。`LINK` 和 `CREATE` 才能在归属完成后签发平台会话；`PENDING` 不等于已经登录候选账号。未验证邮箱的新身份是否允许先建立一个独立账号，是注册 Policy 的明确选择；若选择 `CREATE`，不得把未验证邮箱写入正式别名，也不得以后仅凭同值静默合并两份业务数据。

## 必须保持的约束

1. **域内唯一**：`(domain, kind, normalized-value)` 的当前已验证登录别名只归属一个 `userId`；该唯一性不包含 Connection。一个 `userId` 可以有多个不同邮箱；模型不判断自然人是否相同。
2. **稳定身份先于可变资料**：同一 Google `sub` 或 GitHub 用户 ID 再次登录仍命中已绑定的 `userId`，即使主邮箱变化；新旧邮箱的绑定状态单独处理，不通过邮箱变化改写外部身份归属。
3. **证据与权限分开**：两个 Provider 返回相同邮箱只产生候选；邮箱验证来源可信且 Domain Policy 允许时可自动绑定，否则补证。邮箱可能换主，敏感目标账号可要求独立于该邮箱的旧凭据。
4. **不凭未验证资料接管账号**：未验证邮箱和手机号不占正式别名，也不能使后来验证该值的人获得预填者留下的密码或旧账号权限。
5. **冲突不静默合并**：已属于不同 `userId` 的身份不会因邮箱后来相同而改绑；账号与业务数据合并是独立的受审计操作。
6. **原子落库**：账号、身份和正式标识的归属使用数据库唯一约束与事务处理并发；先判定成功再签发平台会话。

## 两次登录示例

| 第一次 | 第二次 | RCAM 裁决 |
|---|---|---|
| Auth0 Google 已验证邮箱 E，建立 U1 | Supabase Microsoft 可信验证 E | 先查准确身份；未命中则查 E → U1。若 Domain 允许可信自动关联，`LINK(U1)`；否则 `PENDING`，证明旧账号后再 `LINK(U1)` |
| Google 已验证 E，建立 U1 | Microsoft 仅声称 E，邮箱未验证 | E 不能单独授权；可通过旧 Google 账号再认证后绑定 Microsoft 身份，否则 `PENDING` 或按明确注册 Policy 建独立账号且不绑定 E |
| Microsoft 仅声称 E，没有正式归属 | Google 可信验证 E | 未验证声明不占 E；Google 可按注册 Policy `CREATE` 用户并绑定 E。之后 Microsoft 要重新认证并按策略绑定 |
| GitHub 用户 ID 已绑定 U1，邮箱从 E1 换到 E2 | 同一 GitHub 用户 ID 再次登录 | 准确外部身份直接 `LINK(U1)`；E2 的验证与占用另行处理，E1 是否保留也另行处理 |

更完整的时序与“后来才验证邮箱”的分支见[两次登录流程讨论稿](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md)；表结构和唯一键见[账号标识技术设计](AUTH_ACCOUNT_IDENTIFIER_MODEL.md)。

## 与 RBAC 的关系

RBAC 判断**已有主体能做什么**；RCAM 判断**这次从某个 Realm、通过某条 Connection 认证的身份，应归属哪个平台 Account**。两者处于不同阶段：RCAM 先确定 `userId` 和会话，随后业务授权再评估该会话可访问哪些资源。
