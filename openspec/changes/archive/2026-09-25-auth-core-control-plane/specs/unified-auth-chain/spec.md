# Spec Delta

## MODIFIED Requirements

### Requirement: 单一认证链路
C 端全部 HTTP 请求 SHALL 走所属 Auth Realm 配置的 API 入口，认证态 SHALL 仅由 httpOnly platform session Cookie 承载，前端代码 SHALL NOT 读写平台 token。会话可由本地账号密码或已验证外部身份建立；Gateway 与 L2 SHALL 仅消费平台 session。外部 Provider token 仅用于认证事务或会话兑换，并不得越过外部凭据有效期由平台独立无限续期。

#### Scenario: 登录设置 httpOnly cookie
- **WHEN** 用户在 /auth 页提交正确的用户名密码
- **THEN** 浏览器收到 httpOnly 的 clientAccessToken/clientRefreshToken cookie，页面显示登录态，document.cookie 中读不到 token

#### Scenario: 认证接口凭 cookie 放行
- **WHEN** 已登录用户访问 /profile
- **THEN** /client-user/profile 等接口经代理携带 cookie 返回 200，页面展示用户数据

#### Scenario: access token 过期自动续期
- **WHEN** access token 失效（401）而 refresh token 仍有效
- **THEN** 本地账号密码会话自动调用 /client-user/refresh（凭 cookie）后重放原请求；外部身份会话必须重新验证当前外部凭据

#### Scenario: 未登录访问受保护页
- **WHEN** 未登录用户访问 /profile
- **THEN** 跳转到 /auth（不是不存在的 /login 或 /auth/login）
