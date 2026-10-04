# client-identity-directory Specification

## Purpose
将已验证的外部身份稳定映射到平台内部 ClientUser，同时避免 email、手机号和显示资料造成越权自动合并。

## Requirements

### Requirement: 外部身份唯一映射

系统 SHALL 以 identityDomainId + connectionId + issuer + subject 保存准确路径身份到稳定 ClientUser 的映射。受审核的供应商账号及原始身份锚点 SHALL 在固定 Domain/实例/RP 范围内复用用户；显示 email/phone/nickname/avatar SHALL NOT 自动授权已有用户。合格联系证明只能按 Domain 策略形成候选，冲突 SHALL 拒绝或补证，不静默转移身份/业务数据。

#### Scenario: 同 email 的不同身份
- **WHEN** 两条身份只在显示资料声称相同 email
- **THEN** 不自动合并 ClientUser

#### Scenario: 同实例不同路径
- **WHEN** 同 Domain/Integration/RP 的两条 Connection 提供同一已验证供应商账号锚点
- **THEN** 返回同一个 userId，即使邮箱变化

#### Scenario: 未经审核的额外锚点
- **WHEN** 任意 Remote 声称 Google 原始 subject 或其它 Integration 的账号
- **THEN** 拒绝额外证明，不按该锚点绑定账号

#### Scenario: 账号锚点或别名冲突
- **WHEN** 经核验锚点或 email/phone 候选分别指向不同 userId
- **THEN** 不选择排序首项，不自动合并业务数据

#### Scenario: 已映射身份邮箱变化
- **WHEN** 供应商准确身份不变而主邮箱改动
- **THEN** 仍返回原 userId，新别名独立验证且不抢占其它用户正式别名

### Requirement: 用户主动绑定身份

系统 SHALL 仅在用户同时证明当前平台会话和待绑定外部身份后建立新的映射；已绑定给其它 ClientUser 的身份 SHALL NOT 被自动转移。

#### Scenario: 主动绑定成功
- **WHEN** 已登录用户完成一个未绑定外部身份的重新认证
- **THEN** 该身份被绑定到当前 ClientUser，之后可用于登录

### Requirement: 内置身份与外部身份统一绑定

系统 SHALL 将通过 `local-password` 验证的本地账号保存为显式 AuthExternalIdentity，并以稳定本地
issuer/subject 指向既有或新建的 ClientUser。本地身份、Auth0、Supabase 或其它 Connection 只有在
用户同时证明当前平台会话和待绑定身份时才能指向同一 ClientUser；相同 email、手机号、昵称或
头像 SHALL NOT 触发自动绑定或合并。

#### Scenario: 本地身份映射既有业务用户
- **WHEN** 历史用户名密码用户完成迁移后的首次认证
- **THEN** 本地 External Identity 指向其原有 ClientUser，而不是创建第二个业务用户

#### Scenario: 相同 email 的本地与 Auth0 身份
- **WHEN** 一个本地身份与一个未绑定 Auth0 身份声明相同 email
- **THEN** 系统保持两个独立 ClientUser，直到用户主动完成身份绑定流程

### Requirement: 联系方式关联资格
系统 SHALL 按 Domain 来源许可及可信联系证明寻找唯一用户。存在旧密码或未证明路径时 SHALL 要求主动补证；纯可信方式可以按显式策略关联。

#### Scenario: 跨供应商邮箱
- **WHEN** 两个受信来源在相同 Domain 证明同一邮箱且已有账号允许安全自动关联
- **THEN** 复用同一 userId；未验证资料、号码换主及冲突不静默合并
