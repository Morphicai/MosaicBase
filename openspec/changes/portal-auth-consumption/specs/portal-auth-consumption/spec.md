# Spec Delta

## Purpose

让 Portal 以 Realm discovery 安全消费已配置的登录方式，并由宿主控制界面和导航，不重复实现
Provider 配置、身份映射或平台 token 管理。

## ADDED Requirements

### Requirement: Portal 按 Realm discovery 渲染登录方式

Portal SHALL 在加载登录界面时读取 Realm 的公开登录方式描述，仅展示已启用、已绑定、标准类型的
Connection。Portal SHALL 根据 interaction 类型调用 Auth API，不得通过环境变量判定 Connection
是否可用或将 Provider 配置作为浏览器身份来源。

#### Scenario: 用户名密码入口可用
- **WHEN** Realm discovery 返回 username-password credential-request descriptor
- **THEN** Portal 按 descriptor 的 identifierKinds、密码长度和注册开关渲染表单

#### Scenario: Connection 被停用
- **WHEN** 管理员停用或归档一个 Connection 后用户刷新登录页
- **THEN** Portal 不再展示该登录方式

### Requirement: Portal 不持久化认证凭据

Portal SHALL 将密码和外部 access token 只用于一次认证请求；平台 session 仅由 httpOnly Cookie
承载。Portal SHALL NOT 将平台 token、Provider token、密码或 Provider Secret 写入 localStorage、
sessionStorage 或应用状态。

#### Scenario: native registration
- **WHEN** 用户通过 Portal 提交允许注册的用户名密码表单
- **THEN** Portal 调用 Auth Realm Connection 注册接口并以平台 Cookie 建立登录态，不读取 token

### Requirement: Portal Profile View 与 session 生命周期

Portal SHALL 消费统一 Profile View 展示资料，并通过 Auth session refresh endpoint 轮换 session。
未认证或 refresh 失败时，Portal SHALL 清除仅用于展示的用户缓存并由宿主决定导航。

#### Scenario: provider profile
- **WHEN** 已登录外部用户访问个人资料页
- **THEN** Portal 展示统一 Profile View 的 nickname、avatar 和带来源的 email，而不推断平台登录标识
