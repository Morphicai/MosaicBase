# Spec Delta

## MODIFIED Requirements

### Requirement: 外部身份唯一映射
系统 SHALL 以 Domain＋Connection＋issuer＋subject 保留准确路径关系，并使用受审核的供应商账号／原始身份锚点复用稳定 ClientUser。只有合格已验证别名及 Domain Policy SHALL 形成关联候选；显示 email/phone、昵称或头像 SHALL NOT 自动授权已有账号。冲突或证据不足 SHALL 补证或拒绝。

#### Scenario: 同 email 的不同身份
- **WHEN** 两条身份只在显示资料中声明相同 email
- **THEN** 系统不自动合并或授予对方 ClientUser 权限

#### Scenario: 同供应商稳定账号的不同方式
- **WHEN** 同一 Integration 和 Domain 的两条路径分别证明同一稳定供应商账号
- **THEN** 两次登录归属同一 ClientUser，不依赖主邮箱是否变化

#### Scenario: 伪造规范身份
- **WHEN** 未获准的远程服务声称一个 Google 原始 subject
- **THEN** 平台拒绝该额外证明，不按该 subject 关联用户

### Requirement: 内置身份与外部身份统一绑定
原生密码、Better Auth 和外部供应商 SHALL 都通过平台目录映射到 ClientUser；已绑定身份 SHALL 不自动转移。合格联系证明只能按 Domain Policy 关联，需旧账号认证的目标 SHALL 完成补证。用户名注册无需邮箱，供应商临时邮箱 SHALL NOT 占据平台已验证别名。

#### Scenario: 本地身份映射既有业务用户
- **WHEN** 历史用户名用户通过迁移后原生路径认证
- **THEN** 返回原 ClientUser 而不是创建第二个业务用户

#### Scenario: 相同 email 的本地与 Auth0 身份
- **WHEN** 未绑定来源仅声明与本地账号相同的 email
- **THEN** 不自动绑定；若取得合格证明仍需要旧账号认证，则先进入补证
