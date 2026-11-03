# Spec Delta

## ADDED Requirements

### Requirement: 管理端 SSO 复用统一认证链
管理端经外部身份源的登录 SHALL 走统一认证链:Provider 只验证身份,平台统一完成身份映射并签发 HttpOnly Cookie 会话;管理端前端代码 SHALL NOT 读写平台 token。会话建立 SHALL 仅由已绑定管理域 Connection 的 Provider Runtime 触发,不得存在绕过统一链的第二条管理端 SSO 登录接口。

#### Scenario: 统一链建立管理会话
- **WHEN** 管理端 SSO 回调完成身份验证与链接判定
- **THEN** 平台经统一链签发 HttpOnly 管理会话,响应不包含任何管理员 token

#### Scenario: 无旁路接口
- **WHEN** 审计管理端认证路由
- **THEN** 不存在不经统一认证链即可建立管理会话的接口
