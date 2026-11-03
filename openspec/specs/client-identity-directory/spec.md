# client-identity-directory Specification

## Purpose
将已验证的外部身份稳定映射到平台内部 ClientUser，同时避免 email、手机号和显示资料造成越权自动合并。

## Requirements

### Requirement: 外部身份唯一映射

系统 SHALL 以 `identityDomainId + connectionId + issuer + subject` 唯一标识每条已验证外部身份，并将其映射到一个内部 `ClientUser`。准确外部身份已绑定时 SHALL 保持原 `userId`；相同邮箱、手机号、昵称或头像的原始资料 SHALL NOT 单独触发自动合并。本次认证能核实可信 Google 原始 `iss + sub` 时，系统可按 Identity Domain 级规范身份映射让不同 Google Connection 指向同一用户。不同 Provider 的同一邮箱在唯一已绑定且先前已验证的邮箱别名、新身份的本次可信证明和 Domain 自动关联准入条件同时满足时 SHALL 能映射同一 `ClientUser`，即使上游 Provider 类型与 subject 不同；不满足时 SHALL 支持旧账号独立凭据再认证后的绑定。

#### Scenario: 同 email 的不同身份
- **WHEN** 两条不同外部身份声称相同 email，却没有满足当前邮箱控制权和 Identity Domain Policy 的证明
- **THEN** 系统不据此把它们自动映射为同一 `ClientUser`

#### Scenario: 可信 Google 规范身份
- **WHEN** 两条经审核的供应商 Google 路径均证明本次认证的原始 Google `iss + sub` 相同
- **THEN** 两条外部身份在同一 Identity Domain 指向同一 `ClientUser.userId`

#### Scenario: 不同 Provider 的同一可信邮箱
- **WHEN** Auth0 Google 身份已为用户 A 正式验证并绑定邮箱 E，随后 Supabase Microsoft 身份在本次认证中提供 E 的可信验证证明，且 Domain Policy 明确允许目标账号自动关联
- **THEN** 新外部身份直接绑定用户 A，登录返回相同的 `ClientUser.userId`，不创建第二个业务用户

#### Scenario: 未验证邮箱预占
- **WHEN** 用户 B 先用未验证邮箱 E 建立密码凭据，随后 E 的真实持有人通过另一 Provider 完成可信邮箱验证
- **THEN** 系统不把新身份接到用户 B，也不让 B 的旧密码进入真实持有人的账号；E 的正式归属由后续独立注册或恢复流程确定

#### Scenario: 已验证邮箱可能换主
- **WHEN** 新 Provider 证明目前能控制 E，但 E 已归属具有独立登录凭据且不符合自动关联准入的旧账号 A
- **THEN** 系统要求独立于 E 的旧账号凭据或受审计恢复，单独的邮箱 OTP 不足以绑定新身份或签发 A 的会话

#### Scenario: Microsoft 邮箱证明不足
- **WHEN** Supabase Microsoft 身份只返回与用户 A 相同的邮箱字符串或未经核实的验证标志
- **THEN** 系统返回 `link_required` 并要求补验证，不自动创建 E 的第二个正式归属或签发用户 A 的会话

#### Scenario: 同邮箱外部身份已归属不同用户
- **WHEN** 相同邮箱 E 的两条外部身份已经分别绑定用户 A 和用户 B
- **THEN** 系统标记冲突，不静默改写任一外部身份归属或合并 A、B 的业务数据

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

系统 SHALL 在已登录用户重新证明当前平台账号与待绑定外部身份后允许主动绑定。准确外部身份或规范 Google 身份已归属其它 `ClientUser` 时 SHALL 拒绝抢占；自动归属只可按已启用的可信规范身份或邮箱／手机号证明 Policy 执行，且冲突时 SHALL 停止自动关联。

#### Scenario: 主动绑定成功
- **WHEN** 已登录用户完成一个未绑定外部身份的重新认证，且没有与其它用户的归属冲突
- **THEN** 该身份被绑定到当前 `ClientUser`，之后可用于登录

#### Scenario: 邮箱和手机指向不同用户
- **WHEN** 新外部身份的邮箱候选是用户 A，手机号候选是用户 B
- **THEN** 系统停止自动关联，不转移标识或合并 A、B，并记录可处理的冲突

### Requirement: 内置身份与外部身份统一绑定

系统 SHALL 将通过 `local-password` 验证的本地账号保存为显式 AuthExternalIdentity，并以稳定本地 issuer/subject 指向既有或新建的 `ClientUser`。本地、Auth0、Supabase 或其它 Connection 的身份 SHALL 先按准确外部身份、再按可信规范身份、最后按已启用且证明充分的邮箱／手机号归属 Policy 解析；无合格证据时 SHALL 保持独立账号或进入用户主动绑定流程。Provider 的原始联系资料与展示字段 SHALL NOT 单独决定归属。

#### Scenario: 本地身份映射既有业务用户
- **WHEN** 历史用户名密码用户完成迁移后的首次认证
- **THEN** 本地 External Identity 指向其原有 `ClientUser.userId`，而不是创建第二个业务用户

#### Scenario: 相同 email 的本地与 Auth0 身份
- **WHEN** 一个本地身份与一个未绑定 Auth0 身份声明相同邮箱，但没有满足 Domain 归属 Policy 的证明
- **THEN** 系统保留原账号归属，要求额外证明后才可能绑定，不按相同邮箱静默合并

### Requirement: 联系方式关联资格
系统 SHALL 按 Domain 来源许可及可信联系证明寻找唯一用户。存在旧密码或未证明路径时 SHALL 要求主动补证；纯可信方式可以按显式策略关联。

#### Scenario: 跨供应商邮箱
- **WHEN** 两个受信来源在相同 Domain 证明同一邮箱且已有账号允许安全自动关联
- **THEN** 复用同一 userId；未验证资料、号码换主及冲突不静默合并
