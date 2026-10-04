# supabase-client-authentication Specification

## Purpose
允许已有 Supabase 用户 session 在不泄露 Supabase signing secret 的前提下兑换为平台 C 端会话。

## Requirements

### Requirement: Supabase JWT 兑换

系统 SHALL 仅使用 Connection 固定 Project 的非对称 JWKS、允许算法、issuer、audience、有效期和 subject 验证 Supabase 用户 JWT。默认允许算法 SHALL 为 `RS256` 与 `ES256`，管理员配置 `algorithms` 时 SHALL 仅接受该更窄的明确白名单。验证成功后 SHALL 产生 VerifiedExternalIdentity；shared signing secret、任意 JWKS URL 或错误 audience 的 token SHALL 被拒绝。

#### Scenario: 合法 Supabase session
- **WHEN** C 端提交来自已绑定 Supabase Project 的合法用户 JWT
- **THEN** 系统完成身份兑换且不保存或要求该项目 JWT signing secret

### Requirement: 公共客户端 Key 消费现有 Supabase 认证

系统 SHALL 允许通过固定项目的有效公共客户端 Key 探测认证设置并完成已部署的 Google PKCE 认证。适配器 SHALL 优先引导 Publishable Key，并明确支持供应商当前仍有效的 anon 公共 Key；SHALL 拒绝 service_role、secret Key 或 signing secret 作为运行公共 Key。字段及调用方 SHALL 使用当前统一名称，不增加旧字段兼容层。Key 值 SHALL 受安全存储保护，不进入公开状态、SDK 配置、日志或审计。

#### Scenario: 已有项目只有 anon 公共 Key
- **WHEN** 用户提供该项目仍有效的 anon 公共 Key
- **THEN** 插件可以执行固定项目探测，不要求管理 OAuth 或创建新的上游 Key

#### Scenario: 特权 Key 被误填
- **WHEN** 用户填写 service_role 或 secret Key
- **THEN** 拒绝保存为公共运行凭据，不对上游进行管理或特权数据调用

#### Scenario: Key 被上游拒绝
- **WHEN** 固定项目公开设置接口返回 401/403
- **THEN** 返回需要处理运行连接的安全原因，不能误报管理 Scope 不足或自动尝试创建 Key

### Requirement: 公开设置探测与 Google 本次证明分离

Supabase 插件 SHALL 如实返回公开设置能确认的认证开关及注册能力，不能将邮箱开关解释为所有邮箱登录流程均就绪；未部署方法 SHALL 仅展示。Google 认证 SHALL 复用平台拥有的 PKCE 事务，核验固定 Supabase issuer/audience/过期时间及 Token subject 和用户结果一致；RS256/ES256 SHALL 使用固定项目 JWKS 验签，HS256 SHALL 调固定项目 `/auth/v1/user` 由 Auth 服务验证服务端 PKCE 交换取得的 Token，SHALL NOT 索取 signing secret 或把未验证解码当作证明。非对称验签失败 SHALL NOT 回退到 Auth 服务验证，并核验本次 Google 证明与当前 Supabase 身份相关性。探测开关或历史 identities SHALL NOT 替代本次证明、身份准入或真实试登录。

#### Scenario: Google 已配置但未试登录
- **WHEN** 公开设置 Google=true 且公共 Key 可用
- **THEN** 显示上游已开启和待验证，不自动创建用户、Session 或发布

#### Scenario: Microsoft 已开启但 Runtime 未部署
- **WHEN** 公开设置 azure=true
- **THEN** 展示 Microsoft 上游状态及未支持原因，不能试登录或向 C 端发布未实现路径

#### Scenario: Google 身份不匹配
- **WHEN** Supabase Token 用户与本次 Google 证明不一致或事务已消费
- **THEN** 认证失败，不建立平台会话，不凭历史身份列表执行关联

#### Scenario: 供应商配置缺项
- **WHEN** Google 或平台回调在上游未正确配置
- **THEN** 插件提供当前项目配置入口与固定回调说明，由用户在 Supabase 完成配置后重新检查及验证，平台不重复保存 Google 应用 Secret

#### Scenario: 项目使用对称 JWT 且 JWKS 为空
- **WHEN** 服务端 PKCE Code 交换返回 HS256 access token
- **THEN** 通过同项目公共客户端 Key 和该 Token 调固定 `/auth/v1/user`，只在服务器验证成功且用户 ID 与 Code 交换用户及 Token subject 一致时继续核验本次 Google 证明

#### Scenario: Auth 服务拒绝或身份不一致
- **WHEN** Auth 服务返回错误/重定向、用户不匹配，或返回的 Google 身份与本次 Google UserInfo 不一致
- **THEN** 认证失败；不跟随重定向，不建立平台会话，不使用浏览器传入 Token 或展示资料替代证明

#### Scenario: 非对称验签失败
- **WHEN** RS256/ES256 Token 的签名、算法或 key 不被固定 JWKS 接受
- **THEN** 立即拒绝，不尝试对称验证分支或 Auth 服务回退
