# Spec Delta

## MODIFIED Requirements

### Requirement: 单一认证链路

C 端全部 HTTP 请求 SHALL 走所属 Auth Realm 配置的 API 入口，认证态 SHALL 仅由 httpOnly platform
session Cookie 承载，前端代码 SHALL NOT 读写平台 token。会话只能由已绑定 Connection 的 Auth API
建立或刷新；直接 Google 与内置用户名密码 SHALL 最终使用同一平台 session。Gateway 与 L2
SHALL 仅消费平台 session。Google token 仅在服务端认证事务中使用，并不得越过外部凭据
有效期由平台独立无限续期。Auth0/Supabase 不参与本次新增登录链路；历史 Connection 和
身份数据的迁移另行规划。

#### Scenario: 登录设置 httpOnly cookie
- **WHEN** 用户通过 Realm 的已启用登录方式完成认证
- **THEN** 浏览器收到 httpOnly 的 clientAccessToken/clientRefreshToken cookie，页面显示登录态，document.cookie 中读不到 token

#### Scenario: 认证接口凭 cookie 放行
- **WHEN** 已登录用户访问 /profile
- **THEN** /client-user/profile 等接口经代理携带 cookie 返回 200，页面展示用户数据

#### Scenario: 服务端查询会话
- **WHEN** Portal 服务端以当前请求 Cookie 查询 `GET /auth/session`
- **THEN** 平台返回经过撤销、Realm、Connection 和用户状态校验的安全摘要，未登录返回明确状态，
  网络故障不伪装为未登录

#### Scenario: access token 过期自动续期
- **WHEN** access token 失效而 refresh token 仍有效
- **THEN** 宿主在可写响应头的入口调用 Auth session refresh endpoint，透传新 Cookie 并重放
  原请求；外部身份会话不得超过 Provider 允许的有效期

#### Scenario: 未登录访问受保护页
- **WHEN** 未登录用户访问 /profile
- **THEN** 宿主应用跳转到 /auth

### Requirement: 注册即登录

当 username-password Connection Policy 开放注册且未要求额外验证时，注册成功后 SHALL 直接由 Auth
API 设置平台 Cookie；Portal/SDK SHALL 不调用已删除的 client-user 登录端点补建 session。

#### Scenario: 注册后免二次登录
- **WHEN** 用户完成允许立即认证的内置用户名密码注册
- **THEN** 页面直接进入登录态，无需再输一次密码

#### Scenario: 注册需额外验证
- **WHEN** Connection Policy 要求验证联系标识
- **THEN** Auth API 不签发受保护平台 session，Portal 按公开 descriptor 展示验证下一步而不回退到旧登录端点
