# Spec Delta

## Purpose

让 Portal 使用独立 Auth SDK/UI 和 Realm 公开配置，完成直接 Google 与内置密码登录，并在
首份服务端 HTML 中展示可信用户状态。Portal 保持对页面与导航的控制。

## ADDED Requirements

### Requirement: Portal 按 Realm discovery 渲染登录方式

Portal SHALL 通过 `@optimus/auth-ui`／`@optimus/auth-sdk` 读取 Realm 公开配置，仅展示
已启用、已绑定且就绪的 Google 与内置密码 Connection。Portal SHALL 使用 `connectionKey`
发起后台认证事务，不得通过环境变量决定 Google 是否可用，亦不得把 Auth0/Supabase
作为新登录链路或把 Google Client 配置写入页面逻辑。

#### Scenario: 用户名密码入口可用
- **WHEN** Realm 公开配置返回 username-password credential-request descriptor
- **THEN** Portal 按 descriptor 的 identifierKinds、密码长度和注册开关渲染表单

#### Scenario: Google 入口可用
- **WHEN** 当前 Realm 的公开配置返回 `kind=google` 的 redirect descriptor
- **THEN** Portal 显示 Google 按钮，使用其 `connectionKey` 发起 begin，并由宿主执行授权跳转

#### Scenario: Connection 被停用
- **WHEN** 管理员停用或归档一个 Connection 后用户刷新登录页
- **THEN** Portal 不再展示该登录方式

#### Scenario: 页面与弹窗共用登录实现
- **WHEN** 用户从 C 端 Header 打开登录或注册弹窗
- **THEN** 弹窗渲染与 `/auth` 页面相同的 AuthPanel、Realm methods 和 Policy；关闭弹窗不丢失当前页面，Google 回调返回原页面

### Requirement: Portal 不持久化认证凭据

Portal SHALL 将密码只用于一次认证请求；平台 session 仅由 HttpOnly Cookie 承载。
Portal SHALL NOT 将平台 token、Google token、密码或 Provider Secret 写入 localStorage、
sessionStorage、应用状态或状态订阅事件。只允许保存非敏感的站内导航意图。

#### Scenario: native registration
- **WHEN** 用户通过 Portal 提交允许注册的用户名密码表单
- **THEN** Portal 调用 Auth Realm Connection 注册接口并以平台 Cookie 建立登录态，不读取 token

### Requirement: Portal Profile View 与 session 生命周期

Portal SHALL 消费经平台核实的 session 用户与统一 Profile View 展示资料，并通过 Auth session
refresh endpoint 轮换 Cookie。未认证时由宿主决定导航；网络故障 SHALL 表示为不可用，
不得误报退出或把本地缓存用户作为授权事实。

#### Scenario: provider profile
- **WHEN** 已登录外部用户访问个人资料页
- **THEN** Portal 展示统一 Profile View 的 nickname、avatar 和带来源的 email，而不推断平台登录标识

### Requirement: Portal 服务端初始认证状态

Portal SHALL 在需要认证信息的页面／布局按请求查询平台用户，传递最小安全快照给 Auth UI
完成 SSR 与 hydration；受保护的 Server Component SHALL 独立执行服务端认证校验。
过期 Cookie 的刷新 SHALL 在可写响应头的宿主入口处理并透传 `Set-Cookie`，不在 Server
Component 中写 Cookie。用户专属页面和带 `Set-Cookie` 的响应 SHALL 禁止共享缓存。

#### Scenario: 已登录用户首屏
- **WHEN** 请求携带有效平台 Cookie 访问受保护 Portal 页面
- **THEN** 首份 HTML 显示当前用户的授权内容，hydration 不闪烁为匿名或旧用户

#### Scenario: 撤销会话与缓存隔离
- **WHEN** 会话已撤销或另一用户发起独立请求
- **THEN** 服务端不会输出前一个用户的内容，也不会从共享缓存取回其认证响应
