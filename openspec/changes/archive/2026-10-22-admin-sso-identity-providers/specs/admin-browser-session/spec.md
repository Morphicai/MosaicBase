# Spec Delta

## ADDED Requirements

### Requirement: SSO 建立的管理会话纳入统一会话语义
经外部身份源 SSO 建立的管理浏览器会话 SHALL 具有独立随机 sid 与持久服务端状态,与密码登录会话接受相同的守卫校验、刷新、自省与 embed 约束。改密、受控重置、停用或删除账号 SHALL 使 SSO 会话与密码会话一并失效;SSO 会话 SHALL NOT 绕过登录保护与权限链。

#### Scenario: SSO 会话吊销
- **WHEN** 管理员的凭据版本因改密或重置递增
- **THEN** 其全部 SSO 会话与密码会话同时不能通过平台校验或自省

#### Scenario: SSO 会话不绕过权限
- **WHEN** 经 SSO 登录的管理员调用超出其角色的接口
- **THEN** 平台服务端按既有权限规则拒绝,与会话建立方式无关
