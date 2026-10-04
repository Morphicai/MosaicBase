# auth-provider-runtime Specification

## Purpose
定义所有外部身份 Driver 共用的认证事务、验证结果和注册行为，使 Provider 只验证身份而不接管平台用户、会话或授权。

## Requirements

### Requirement: 统一 Provider 事务
系统 SHALL 通过 begin 与 complete 处理 Provider 认证，公开方式仅为 form、redirect、custom-ui。供应商步骤 SHALL 由适配器拥有，平台 SHALL 固定来源、账号边界与事务。complete SHALL 只在可信身份证明通过后归属账号和建立平台 Session；供应商 token SHALL NOT 返回消费端。

#### Scenario: Provider 完成认证
- **WHEN** 已启用 Connection 的 Driver 完成验证
- **THEN** 身份目录收到统一 VerifiedExternalIdentity，而 Driver 不创建 ClientUser 或签发平台 token

#### Scenario: 内置凭据请求
- **WHEN** 对启用的 username-password Connection 调用 begin
- **THEN** 返回 form 方式与允许公开的描述，不暴露凭据或账号存在性

#### Scenario: 凭据 transaction 重放
- **WHEN** 完成或已消费的事务被再次 complete
- **THEN** 拒绝请求，不重复认证和 Session 签发

### Requirement: Driver allowlist 与契约测试

系统 SHALL 只解析已注册且允许在当前部署运行的 Driver；每个 Driver SHALL 通过共用 conformance suite 覆盖成功、失败、过期和重放行为。

#### Scenario: 未注册 Driver
- **WHEN** Connection 引用未注册 Driver
- **THEN** 系统拒绝启动该 Connection 的认证事务

### Requirement: Provider 认证入口

系统 SHALL 只提供 realm-scoped 的 begin 与 transaction-scoped 的 complete 入口。OIDC
callback SHALL 通过一次性 `state` 找回 transaction；Supabase 等 token exchange SHALL 通过
一次性 transaction ID 完成。入口不得接受客户端指定的 issuer、JWKS URL、Driver 或
Connection 公开配置，且响应不得回传外部 token 或平台 token。

#### Scenario: 浏览器完成 OIDC callback
- **WHEN** IdP 将 code 与 state 回调至平台固定 callback
- **THEN** 系统消费对应 transaction、设置平台 session Cookie，并仅跳转至管理员预配置的完成地址

### Requirement: Realm 登录方式公开描述

系统 SHALL 为 C 端公开一个 Realm-scoped、无 Secret 的已启用登录方式描述，只包含允许展示的
standard Connection、显示名称、排序、交互种类和 Provider Policy 的公开字段。测试、停用、归档、
未绑定的 Connection 以及管理/运行时凭据 SHALL NOT 出现在该描述中。

#### Scenario: 消费端发现可用登录方式
- **WHEN** 任一 C 端消费端为已启用 Realm 请求登录方式描述
- **THEN** 响应包含 Auth0、Supabase 或内置凭据等已绑定标准入口的安全描述，后续 Portal/SDK 可据此实现而无需修改 Auth API

#### Scenario: Connection 被归档
- **WHEN** 管理员归档一个已展示的 Connection 后请求 Realm 登录方式描述
- **THEN** 该 Connection 不再出现，且浏览器无法借旧 key 开始认证

### Requirement: 标准联邦认证与本次证明

系统 SHALL 优先以 OIDC authorization code + PKCE 接入交互式 IdP，固定发行者、运行应用、回调和事务；核验签名、算法、issuer、audience/azp、时间、state、nonce。身份及额外声明 SHALL 经来源准入后交目录；供应商 token SHALL NOT 出现在平台 SDK 响应。认证时间 SHALL 使用可信认证事件，签发时间不能代替旧账号再认证。

#### Scenario: 标准 IdP 登录
- **WHEN** 已配置标准 IdP 返回匹配 state 的 code 和有效 ID token
- **THEN** 平台解析供应商身份并由 RCAM 归属后发平台 Cookie，供应商无需实现私有 begin/complete

#### Scenario: 签名或事务替换
- **WHEN** 返回错 nonce/issuer/audience/azp/算法/过期签名或被消费的 state
- **THEN** 认证失败且不签平台 Session

#### Scenario: 声明原始方法但没有证据
- **WHEN** 托管 IdP 仅返回自己的 subject 或历史关联账号列表
- **THEN** 平台只接受供应商身份，不凭 hint/列表生成 Google 原始锚点

#### Scenario: 再认证时间
- **WHEN** 旧会话只获得新签发 token，未满足补证需要的认证时间
- **THEN** 不把 iat 当作刚完成再认证，不完成旧账号补证

### Requirement: 不可预测且稳定的平台用户标识

系统 SHALL 为每个新平台客户端用户生成随机 UUID v4，所有认证响应、会话、JWT subject、身份归属和业务引用 SHALL 使用同一个字符串 userId。用户标识 SHALL NOT 为自增数字或由邮箱、手机号、供应商 subject 派生的可预测值。不可预测标识 SHALL NOT 替代资源权限验证。

#### Scenario: 原生注册和第三方登录
- **WHEN** 原生注册或首次第三方认证创建平台用户
- **THEN** 返回 UUID v4 字符串，身份、别名、审计和会话引用相同 UUID

#### Scenario: 再次认证及跨来源归属
- **WHEN** 已有用户再次登录，或另一来源经既定 RCAM 策略归属同一个用户
- **THEN** userId 保持不变，资料查询和会话刷新使用同一个 UUID

#### Scenario: 开发数据重建
- **WHEN** 迭代期将旧自增用户模型升级为 UUID 模型
- **THEN** 明确清理客户端测试账号与会话后重建；管理员和认证来源配置保留，不提供旧数字 ID 映射或运行时兼容

### Requirement: 认证事务接收不透明 values

Credential 和 Challenge transaction SHALL 通过 connectionKey 固定适配器上下文，并允许 complete 提交不透明 `values`。平台 SHALL 做事务过期、一次性消费、结构大小、字段 secret 脱敏和重放保护；不得按 email/password 等字段名在核心中分支认证。

#### Scenario: 密码 values
- **WHEN** SDK 提交 `{ email, password }` 到 Supabase Connection
- **THEN** 平台将 values 交给该 Connection 的适配器，验证成功后由 RCAM 归属平台用户并签发平台 Session

#### Scenario: challenge 重放
- **WHEN** OTP 或二维码 challenge 已确认、过期或已消费后再次 complete
- **THEN** API 拒绝请求，不再次调用适配器，不签发新 Session

### Requirement: Challenge 状态查询和订阅

平台 SHALL 提供 transaction-scoped 的 Challenge 状态读取，并允许 SDK 通过轮询、SSE、WebSocket 或等价 transport 订阅状态。状态读取不得泄露用户密码、供应商 token 或未确认的用户身份。

#### Scenario: 二维码确认
- **WHEN** 手机端完成二维码确认
- **THEN** 桌面端 SDK 收到 confirmed，但状态查询不建立 Session；发起端调用 complete，Driver 独立核验最终证明并一次性消费事务，当前响应写平台 Cookie，随后 SDK 读取平台 Session

### Requirement: 认证结果统一为平台 Session

无论输入字段来自密码、OTP、二维码或设备确认，Runtime SHALL 只通过平台身份目录归属用户并签发平台 Session。API SHALL NOT 把供应商 Session 透传给 SDK。

#### Scenario: 多供应商相同 FormSchema
- **WHEN** Auth0 和 Supabase 都返回邮箱密码 FormSchema
- **THEN** SDK/UI 使用相同的通用流程，实际供应商调用和身份证明由各自适配器完成

### Requirement: 事务动作与可信完成票据
form/custom-ui 的动作 SHALL 绑定原事务和发起端；服务器 SHALL 依据部署适配器处理不透明输入，只公开安全 UI 数据。供应商身份验证完成后，平台 SHALL 返回绑定该事务的短期一次性完成票据；票据兑换 SHALL 经过来源重验和统一身份准入，且 SHALL NOT 依赖前端声明的用户身份。

#### Scenario: 任意供应商步骤
- **WHEN** 发起端提交适配器支持的动作
- **THEN** 返回下一份安全 UI 数据或完成票据，SDK 不决定供应商步骤

#### Scenario: 票据来自另一个事务或发起端
- **WHEN** 使用错 owner token、跨事务票据或已消费票据
- **THEN** 认证被拒绝，不创建 Session

#### Scenario: 等待期间来源变化
- **WHEN** 来源、Realm、绑定被停用或配置发生变化
- **THEN** 后续动作或票据兑换失败，不签平台 Cookie

### Requirement: 自定义事务取消与并发
取消 SHALL 使事务不可完成，动作和完成 SHALL 有并发保护、过期检查及请求预算。迟到的组件通知 SHALL NOT 改变已取消或已切换的登录实例。

#### Scenario: 用户取消后迟到完成
- **WHEN** 取消后再次提交动作或完成票据
- **THEN** 拒绝认证，用户状态不变

### Requirement: 已审查的短信手机号证明准入
Runtime SHALL 只接收来源、当前认证、主体与手机号相符的已审查短信验证证明，经过统一身份准入后交给目录；前端 phoneVerified 标记 SHALL NOT 作为账号归属证明。

#### Scenario: 当前 Supabase SMS OTP 证明
- **WHEN** 部署的手机号 Driver 完成 /verify 并核验返回身份和手机号
- **THEN** Runtime 接受固定的供应商证明来源及证据组合，按 Domain 策略处理手机号别名

#### Scenario: 伪造手机号验证字段
- **WHEN** 未审查来源返回 verifiedPhone 或资料声称 phoneVerified
- **THEN** 不授予可信手机号归属证明或签发不匹配身份的会话
