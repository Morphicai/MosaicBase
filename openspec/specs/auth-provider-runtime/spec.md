# auth-provider-runtime Specification

## Purpose
定义所有外部身份 Driver 共用的认证事务、验证结果和注册行为，使 Provider 只验证身份而不接管平台用户、会话或授权。

## Requirements

### Requirement: 统一 Provider 事务

系统 SHALL 通过 `begin` 和 `complete` 两阶段处理 Provider 认证。`begin` SHALL 为 redirect、
challenge 或 credential-request 返回短期一次性 transaction；`complete` 成功时 SHALL 只返回
已验证的 connectionId、issuer、subject、认证时间、证据和白名单资料。内置凭据 Provider 的
credential-request SHALL 只返回 Connection Policy 允许公开的字段描述与限制，且不得返回凭据、
账号存在性、内部用户 ID、速率限制状态或平台 token。

#### Scenario: Provider 完成认证
- **WHEN** 已启用 Connection 的 Driver 完成验证
- **THEN** 身份目录收到统一 VerifiedExternalIdentity，而 Driver 不创建 ClientUser 或签发平台 token

#### Scenario: 内置凭据请求
- **WHEN** C 端对启用的 `username-password` Connection 调用 begin
- **THEN** 系统创建一次性 transaction 并返回 credential-request 描述，浏览器可据此渲染允许的登录字段但看不到任何敏感或账号存在性信息

#### Scenario: 凭据 transaction 重放
- **WHEN** 已完成、过期或已消费的内置凭据 transaction 被再次用于 complete
- **THEN** 系统拒绝请求且不执行第二次密码校验或 session 签发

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
