# Spec Delta

## MODIFIED Requirements

### Requirement: 可配置的能力授权
服务目录条目 SHALL 支持逐项配置该服务被允许访问的平台能力（grants），取值为 `<资源>:<动作>` 形式的 grant code（如 `user-profile:read-basic`、`points:grant`、`identity:assert`）。

grants SHALL 是与用户权限码（`permCode`）**平行且独立**的体系：服务身份的授权 SHALL NOT 通过借用某个用户的权限来获得。`identity:assert` 仅允许被显式登记为 Remote Provider 的受信服务使用，且只允许其向 auth-service 返回已验证外部身份。

#### Scenario: 管理员调整某服务的授权
- **WHEN** 管理员在服务目录中为某服务增加或移除一个 grant
- **THEN** 该变更 SHALL 在其后的自省结果中生效，无需重新签发 token 或重启服务

#### Scenario: 授权不可经用户身份绕过
- **WHEN** 一个未被授予 `user-profile:read-full` 的服务，改用转发某个持有相应管理端权限的用户 token 的方式调用该接口
- **THEN** 该调用 SHALL 按用户身份而非服务身份处理，SHALL NOT 因用户权限高而使该服务获得其未被授予的服务级能力

#### Scenario: identity assertion 最小授权
- **WHEN** 一个已登记但未被授予 `identity:assert` 的 Remote Provider 调用 auth-service
- **THEN** 系统拒绝其身份 assertion，即使该服务的其它 grants 有效
