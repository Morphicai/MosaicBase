# unified-auth-chain Specification

## Purpose
定义所有 C 端应用共享的单一认证与会话边界：Provider 只负责验证身份，平台统一映射
ClientUser、签发 httpOnly Cookie session，Gateway 与下游服务只消费平台认证结果。

## Requirements

### Requirement: 单一认证链路

C 端全部 HTTP 请求 SHALL 走所属 Auth Realm 配置的 API 入口，认证态 SHALL 仅由 httpOnly platform
session Cookie 承载，前端代码 SHALL NOT 读写平台 token。会话只能由已绑定 Connection 的 Provider
Runtime 建立；本地用户名密码 SHALL 作为内置 Provider 使用同一 transaction、身份映射和 session
链路。Gateway 与 L2 SHALL 仅消费平台 session。外部 Provider token 仅用于认证事务或会话兑换，
并不得越过外部凭据有效期由平台独立无限续期。

#### Scenario: 登录设置 httpOnly cookie
- **WHEN** 用户通过 `username-password` Connection 的 form 模式与公开密码 Policy 提交正确凭据
- **THEN** 浏览器收到 httpOnly 的 clientAccessToken/clientRefreshToken cookie，页面显示登录态，document.cookie 中读不到 token

#### Scenario: 认证接口凭 cookie 放行
- **WHEN** 已登录用户访问 /profile
- **THEN** /client-user/profile 等接口经代理携带 cookie 返回 200，页面展示用户数据

#### Scenario: access token 过期自动续期
- **WHEN** access token 失效（401）而 refresh token 仍有效
- **THEN** 本地账号密码会话自动调用 `/auth/session/refresh`（凭 cookie）后重放原请求；外部身份会话不得越过外部凭据有效期续期

#### Scenario: 未登录访问受保护页
- **WHEN** 未登录用户访问 /profile
- **THEN** 跳转到 /auth（不是不存在的 /login 或 /auth/login）

### Requirement: 注册即登录

当内置用户名密码 Connection Policy 开放注册且未要求完成额外验证时，注册成功后 SHALL 通过统一
Provider Runtime 自动完成登录并仅写入平台 Cookie；客户端不得用第二条直连密码登录接口补建
session。若 Policy 要求额外验证，系统 SHALL 返回下一步验证状态而不建立受保护登录态。

#### Scenario: 注册后免二次登录
- **WHEN** 用户完成允许立即认证的内置用户名密码注册
- **THEN** 页面直接进入登录态，无需再输一次密码

#### Scenario: 注册需额外验证
- **WHEN** Connection Policy 要求验证联系标识
- **THEN** 系统不签发受保护平台 session，并向客户端返回不含敏感数据的验证下一步

### Requirement: 管理端 SSO 复用统一认证链
管理端经外部身份源的登录 SHALL 走统一认证链:Provider 只验证身份,平台统一完成身份映射并签发 HttpOnly Cookie 会话;管理端前端代码 SHALL NOT 读写平台 token。会话建立 SHALL 仅由已绑定管理域 Connection 的 Provider Runtime 触发,不得存在绕过统一链的第二条管理端 SSO 登录接口。

#### Scenario: 统一链建立管理会话
- **WHEN** 管理端 SSO 回调完成身份验证与链接判定
- **THEN** 平台经统一链签发 HttpOnly 管理会话,响应不包含任何管理员 token

#### Scenario: 无旁路接口
- **WHEN** 审计管理端认证路由
- **THEN** 不存在不经统一认证链即可建立管理会话的接口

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
