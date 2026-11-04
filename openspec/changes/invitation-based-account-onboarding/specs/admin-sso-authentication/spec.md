# Spec Delta

## MODIFIED Requirements

### Requirement: 管理员身份链接与预授权
SSO 登录 SHALL NOT 自动创建管理员账号。外部身份 SHALL 链接到已存在的管理员账号后才能建立管理会话;链接 SHALL 由超管预授权(预绑定)或按受控的首次登录绑定流程完成,具体策略在管理域配置中显式声明。预授权 SHALL 支持两种登记形态:完整登记(登记时即持有 issuer 与 subject)与邀请制待认领(登记时以受邀邮箱为 join key,subject 待受邀人首登回调时回填钉死,回填规则见 admin-invitation-onboarding)。未链接、被停用或无权限的身份 SHALL 收到明确的中英文反馈且不建立会话。

#### Scenario: 已链接身份登录
- **WHEN** 外部身份已链接到启用状态的管理员账号
- **THEN** 认证完成后按该账号的角色与权限建立管理会话

#### Scenario: 未预授权身份
- **WHEN** 外部身份未链接任何管理员账号且策略不允许首次绑定
- **THEN** 返回明确的未授权反馈,不创建账号、不建立会话

#### Scenario: 待认领预绑定的首登钉死
- **WHEN** 外部身份首登回调且存在以该已验证邮箱为 join key 的待认领预绑定
- **THEN** 系统将该 (connection, issuer, subject) 回填到该预绑定行并转为已链接,随后按已链接身份建立会话
