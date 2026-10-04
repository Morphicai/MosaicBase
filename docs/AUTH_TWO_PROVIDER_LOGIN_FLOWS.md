# 不同供应商多次登录的归属流程

以下按当前 Directory 的稳定身份优先规则解释。E 表示相同邮箱；只有 Driver 核验、Domain 允许的证明才算可信 E。普通展示邮箱不会占用正式唯一键。示例假定没有已匹配的稳定主体/锚点；若供应商内部已把两个方式绑定到同一账号，平台先复用该稳定归属，不因登录方式名称不同创建第二个用户。

## 1. 已验证 Google → 未验证 Microsoft

```mermaid
sequenceDiagram
    participant G as Google 路径
    participant M as Microsoft 路径
    participant D as 平台 Directory
    G->>D: 首次身份 + 可信 E
    D->>D: 创建 A、稳定身份、正式 E
    M->>D: 新主体，仅展示 E
    D->>D: 不以展示 E 查找或抢占 A
    D-->>M: 按身份准入/注册策略建立独立归属或要求补证
```

不能从邮箱字符串猜测两个主体属于同一自然人。若 Microsoft 之后已有自己的稳定 B 映射，后来验证 E 也不会自动把 B 改成 A；E 的正式归属继续是 A。

## 2. 未验证 Microsoft → 已验证 Google

```mermaid
sequenceDiagram
    participant M as Microsoft 路径
    participant G as Google 路径
    participant D as 平台 Directory
    M->>D: 首次稳定主体，仅展示 E
    D->>D: 可建立 B，但不绑定正式 E；或按准入策略待补证
    G->>D: 新主体 + 可信 E
    D->>D: E 尚无正式归属时创建 A 并绑定 E
    M->>D: 同一已绑定主体再次认证，后来得到可信 E
    D-->>M: 仍返回 B，不转移属于 A 的 E
```

允许两个用户展示相同邮箱，正式别名只有一个归属。若 Microsoft 首次没有建立用户/稳定映射，后续作为新身份提供可信 E 时，可按自动关联策略复用 A；已经绑定的主体不会被邮箱变化重新解释。

## 3. 未验证邮箱账号 → Google

- 供应商要求邮箱确认且返回 verificationRequired 时，平台不建立业务 Session；后续按真实供应商身份及可信证明重新进入归属流程。
- 若已创建原生或供应商账号 B，但 E 未成为正式别名，Google 可以按自己的可信身份建立 A。B 不因同一个展示邮箱自动合并到 A。
- 若 E 已是 B 的正式别名，新 Google 身份必须满足自动关联策略；本地密码账号等受保护候选需要先独立证明旧账号。

## 4. 两次都提供可信相同邮箱

```mermaid
flowchart TD
    First[第一路径证明 E 并归属 A] --> Second[第二路径为新身份且证明 E]
    Second --> Policy{新旧来源与账号安全允许自动关联?}
    Policy -->|允许| Link[第二身份归属 A]
    Policy -->|不允许| Reauth[link_required：旧账号独立再认证]
    Existing[第二身份已经归属 B] --> Stable[保持 B，不转移 A 的正式 E]
```

手机号同样受 Domain 的正式唯一键约束，但新的号码证明不能独立证明旧账号持有人。账号合并/业务数据迁移不是邮箱字符串匹配的副作用，不能靠普通绑定接口绕过已存在身份归属。表结构与准确条件见 [标识模型](AUTH_ACCOUNT_IDENTIFIER_MODEL.md)。
