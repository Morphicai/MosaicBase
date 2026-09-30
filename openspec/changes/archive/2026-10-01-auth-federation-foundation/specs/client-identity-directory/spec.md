# Spec Delta

## MODIFIED Requirements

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
