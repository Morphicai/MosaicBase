# Spec Delta

## ADDED Requirements

### Requirement: Google Connection 直接配置

平台 SHALL 通过现有 Provider Catalog、Onboarding Plan、Credential Store 和 Realm Binding
接入直接 Google Connection。Connection SHALL 显式记录面向公开 UI 的 `methodKind=google`，
与可复用的 OIDC `driverKey` 分离；管理员配置 Client ID、固定回调 URI 和只写 Secret 引用，
Google 的真实 issuer/discovery 由受控配置决定。新登录链路 SHALL NOT 经 Auth0 或 Supabase
中转，浏览器 SHALL NOT 收到 Google Client Secret。历史 Connection 的 `methodKind` 可空，
不得仅凭 generic-oidc Driver 或 issuer 字符串自动标成 Google。

#### Scenario: 管理员启用 Google
- **WHEN** 超管预览并应用有效 Google 配置，再把 Connection 绑定到当前 Realm
- **THEN** 公开配置出现 `kind=google` 的方式，`connectionKey` 指向该真实配置，Secret 只显示引用

#### Scenario: 未完成配置
- **WHEN** Google Connection 缺少必需配置、凭据引用或部署的 Driver
- **THEN** 它不被公开为可用登录方式，管理员可见就绪失败原因

### Requirement: Realm 公开登录方式单一事实源

平台 SHALL 提供白名单化的 Realm 公开配置，包含名称、配置版本及已绑定、已启用、非测试、
非归档且静态配置就绪的 methods。`public-config` SHALL 是唯一公开方式发现入口，
旧 `/methods` 不再保留。
浏览器发起登录只能提交后台公开的 `connectionKey`；begin SHALL 再次校验 Realm、Binding、
Connection 和 Driver 状态，不能信任客户端提交的 `kind`、issuer 或回调地址。首批新 UI
仅将 `google` 和 `password` 作为可展示类型，历史 Auth0/Supabase 类型不会冒充 Google。

#### Scenario: 判断当前是否支持 Google
- **WHEN** 当前 Realm 的公开配置含 `kind=google` 的 method
- **THEN** SDK/UI 可展示 Google；没有该 method 时不得由环境变量或硬编码补出 Google 按钮

### Requirement: Google 身份收敛到平台 Session

Google SHALL 使用后台控制的授权码 + PKCE 流程。回调 SHALL 验证一次性 state、nonce、
ID Token 签名、issuer、audience 和有效期，再以身份域、Connection、issuer、subject 映射
ClientUser，并签发与内置密码相同语义的可撤销平台 Cookie Session。平台 SHALL NOT 按
Google email 自动合并已有 Auth0/Supabase 用户。

#### Scenario: Google 登录成功
- **WHEN** 用户经已绑定 Google Connection 完成真实 Google 回调
- **THEN** 浏览器获得 HttpOnly 平台 Cookie，`GET /auth/session` 返回平台用户，响应无上游 token

#### Scenario: 失效或重放
- **WHEN** 回调 state 重放、nonce 不匹配、Connection 停用或 ID Token 验证失败
- **THEN** 不建立平台 Session，并返回可审计的失败结果
