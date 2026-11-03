# Spec Delta

## ADDED Requirements

### Requirement: 目标资源核对会话 Realm 与认证强度

平台 SHALL 在会话验证结果中提供受验证的 Realm、Identity Domain 与认证方式／强度。要求项目或身份域隔离的受保护资源 SHALL 声明可接受的 Realm／Domain 和最低认证强度，并在访问时核对；会话签名正确且在其原 Realm 有效，SHALL NOT 单独构成访问其它 Realm 资源的授权。允许跨 Realm 共享的资源 SHALL 显式声明共享范围。

#### Scenario: 单因素会话访问其它 Realm 专属资源
- **WHEN** 用户持有 Realm A 的手机 OTP 单因素会话，请求只接受 Realm B 的资源
- **THEN** 资源拒绝请求，不因两个 Realm 共用 `ClientUser.userId` 而放行

#### Scenario: 共享资源明确接受两个 Realm
- **WHEN** 资源显式接受 Realm A 和 Realm B，且会话达到该资源的最低认证强度
- **THEN** 有效会话可访问其授权的共享资源

#### Scenario: 敏感操作要求更强认证
- **WHEN** 手机 OTP 单因素会话请求要求额外已绑定凭据的敏感操作
- **THEN** 系统要求追加验证，不能仅凭手机号已绑定或 OTP 已通过而放行
