# Spec Delta

## ADDED Requirements

### Requirement: 统一链强制 SSO 拦截

统一认证链 SHALL 在会话签发、账号创建与标识绑定之前执行强制 SSO 判定：当目标账号的已验证邮箱标识命中某启用中、未归档 client 域 Connection 声明的 enforced 域名时，仅该 Connection 的认证事务可为此账号建立会话；经任何其它 Connection 的登录、注册或绑定尝试 SHALL 被拒绝，返回稳定业务错误码 `ssoRequired`，不创建会话、不写 Cookie、不完成标识绑定。判定 SHALL 只依据服务端持久化的域名配置与已验证标识，不得接受客户端提交的路由结论。

#### Scenario: 强制域名账号经其它方式登录被拒
- **WHEN** 已验证邮箱命中 enforced 域名的账号经本地密码或社交 Connection 完成凭据校验
- **THEN** 统一链在会话签发前以 `ssoRequired` 拒绝，响应不含用户信息与会话 Cookie

#### Scenario: 强制域名邮箱不得经其它路径绑定
- **WHEN** 注册或账号安全流程尝试把 enforced 域名的邮箱绑定为某账号的已验证标识，且该流程不属于声明此域名的 Connection
- **THEN** 操作被拒绝并返回 `ssoRequired`，账号标识保持不变

#### Scenario: 客户端路由结论不可伪造
- **WHEN** 请求携带与发现入口应答不一致的路由参数试图绕过强制判定
- **THEN** 统一链忽略客户端路由结论，按服务端配置独立判定

#### Scenario: 强制判定优先于账号关联
- **WHEN** 已绑定 enforced 域名邮箱的账号经非强制 Connection 认证，且自动关联策略本可命中该账号
- **THEN** 统一链在关联判定之前直接以 `ssoRequired` 拒绝，不进入挂起关联状态
