# Spec Delta

## ADDED Requirements

### Requirement: 管理域 Realm 的控制面管理
控制面 SHALL 支持创建管理端入口域的 Auth Realm 并绑定同域 Connection,管理域 Realm 的绑定 SHALL 只接受管理端认证请求,C 端 Realm SHALL NOT 被用于建立管理会话。Connection SHALL 按入口域隔离,任一域的配置、凭据与发布变更 SHALL NOT 影响另一域。管理域与 C 端域的配置、发布与审计 SHALL 相互独立;密钥沿用 write-only credential reference,任何读取 API SHALL NOT 返回密钥明文。

#### Scenario: 管理域发布来源
- **WHEN** 超管将管理域的飞书 Connection 发布到管理域 Realm 并启用
- **THEN** 管理后台登录页出现对应 SSO 入口,该来源对 C 端入口不可见

#### Scenario: 域隔离
- **WHEN** 请求以 C 端 Realm 标识发起管理端认证
- **THEN** 控制面与运行时均拒绝,不产生跨域会话

#### Scenario: 配置域隔离
- **WHEN** 尝试将 C 端域的 Connection 绑定到管理域 Realm(或反向)
- **THEN** 绑定被拒绝,两域供应商配置互不可见、互不影响
