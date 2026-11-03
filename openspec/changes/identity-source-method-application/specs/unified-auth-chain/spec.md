# Spec Delta

## MODIFIED Requirements

### Requirement: 管理端 SSO 复用统一认证链

管理端经外部身份源的登录 SHALL 走统一认证链：事务携带 admin-app 应用标识，Provider 只验证身份，统一链按应用归属完成身份映射并签发 HttpOnly Cookie 管理会话；管理端前端代码 SHALL NOT 读写平台 token。会话建立 SHALL 仅由已发布给 admin-app 的方式的 Provider Runtime 触发，不得存在绕过统一链的第二条管理端 SSO 登录接口；一次性票据与 BFF 交接 SHALL 作为 admin-app 的完成策略在统一链内执行。

#### Scenario: 统一链建立管理会话
- **WHEN** 管理端 SSO 回调完成身份验证与链接判定
- **THEN** 平台经统一链按 admin-app 完成策略签发 HttpOnly 管理会话并完成票据交接，响应不包含任何管理员 token

#### Scenario: 无旁路接口
- **WHEN** 审计管理端认证路由（以路由快照比对验收）
- **THEN** 不存在不经统一认证链即可建立管理会话的登录接口；BFF 票据交接（exchange）属部署边界，不在本断言范围

### Requirement: 统一链强制 SSO 拦截

统一认证链 SHALL 在会话签发、账号创建与标识绑定之前执行强制 SSO 判定：当目标账号的已验证邮箱标识命中某启用中、未归档 client-app 登录方式声明的 enforced 域名时，仅该方式的认证事务可为此账号在此应用内建立会话；经任何其它方式的登录、注册或绑定尝试 SHALL 被拒绝，返回稳定业务错误码 `ssoRequired`，不创建会话、不写 Cookie、不完成标识绑定。判定 SHALL 只依据服务端持久化的方式声明与已验证标识，不得接受客户端提交的路由结论；判定 SHALL 按应用归属隔离，admin-app 的 enforced 域名 SHALL NOT 约束 C 端账号。

#### Scenario: 强制域名账号经其它方式登录被拒
- **WHEN** 已验证邮箱命中 enforced 域名的账号经本地密码或社交方式完成凭据校验
- **THEN** 统一链在会话签发前以 `ssoRequired` 拒绝，响应不含用户信息与会话 Cookie

#### Scenario: 强制域名邮箱不得经其它路径绑定
- **WHEN** 注册或账号安全流程尝试把 enforced 域名的邮箱绑定为某账号的已验证标识，且该流程不属于声明此域名的方式
- **THEN** 操作被拒绝并返回 `ssoRequired`，账号标识保持不变

#### Scenario: 客户端路由结论不可伪造
- **WHEN** 请求携带与发现入口应答不一致的路由参数试图绕过强制判定
- **THEN** 统一链忽略客户端路由结论，按服务端配置独立判定

#### Scenario: 强制判定优先于账号关联
- **WHEN** 已绑定 enforced 域名邮箱的账号经非强制方式认证，且自动关联策略本可命中该账号
- **THEN** 统一链在关联判定之前直接以 `ssoRequired` 拒绝，不进入挂起关联状态

#### Scenario: 应用间不串扰
- **WHEN** admin-app 的某方式声明了与 client-app enforced 域名相同的域名
- **THEN** client-app 账号的登录判定不受 admin-app enforced 影响，反之亦然
