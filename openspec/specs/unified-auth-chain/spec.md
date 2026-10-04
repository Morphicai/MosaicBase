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
