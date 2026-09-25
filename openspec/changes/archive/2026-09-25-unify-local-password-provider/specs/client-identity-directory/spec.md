# Spec Delta

## ADDED Requirements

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
