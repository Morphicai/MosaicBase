# Spec Delta

## ADDED Requirements

### Requirement: Provider Extension Contract

系统 SHALL 将 Provider 扩展的配置、运行时认证、管理发现和低权限探测表示为可独立注册的能力。扩展 SHALL 通过版本化 Manifest 声明能力、配置字段、管理权限和运行 Driver；部署期 Registry SHALL 校验 allowlist 与契约版本。

#### Scenario: 注册一个新的 Provider
- **WHEN** 部署注册一个包含 Manifest、Config Adapter 和 Runtime Driver 的 Provider Extension
- **THEN** 平台校验 providerKind、driverKey、contractVersion 和 allowlist，并在后台公开该扩展声明的配置能力

#### Scenario: Provider 未声明管理能力
- **WHEN** Provider 只实现手动配置和 Runtime Driver
- **THEN** 平台不展示管理同步或 OAuth 授权按钮，仍允许按手动配置进行检查和试登录

### Requirement: Provider Management Authorization

系统 SHALL 通过 Management Adapter 统一处理 OAuth2、PAT、M2M Client Credentials 和 Token refresh/revoke。管理授权状态 SHALL 与 Runtime 登录凭据分离，Token SHALL 只通过服务端 Credential Store 保存和解析。

#### Scenario: Supabase OAuth 连接
- **WHEN** 管理员通过一次性 state 和 PKCE 完成 Supabase Management OAuth 授权
- **THEN** 平台交换并加密保存管理授权引用，读取授权 Scope 和 Project 范围，并生成可确认的发现计划

#### Scenario: 浏览器回调不携带管理员 Bearer
- **WHEN** 外部 Provider 重定向回固定管理 OAuth callback
- **THEN** 平台通过短期 HttpOnly Cookie 绑定浏览器，校验一次性 state、PKCE 和发起管理员当前有效性；回后台只携带项目选择句柄，后续项目列表与选择接口仍要求原管理员 Bearer

#### Scenario: Publishable Key 权限不足
- **WHEN** 项目和 Auth 配置读取成功，但 API Keys 读取返回权限不足
- **THEN** 保留配置发现结果并引导为原来源补齐 Secrets Read 后重新授权，不使用 legacy anon 或 Secret Key 替代，也不自动发布登录方式

#### Scenario: 已获读取权限但项目没有 Publishable Key
- **WHEN** API Keys 读取 HTTP 200，但没有可用的 publishable 类型 Key
- **THEN** 在固定项目范围内用 Secrets Write 自动创建 publishable 类型并加密保存；创建被拒绝时返回 `scope_insufficient` 和 `requiredScope=secrets:write`，引导原来源重新授权，不误报缺少 Secrets Read；已有运行凭据保持有效配置状态

#### Scenario: 现有来源重新授权
- **WHEN** 管理员对已有 Supabase Integration 重新发起管理授权
- **THEN** 授权流程固定原 Integration ID/Key 和 Project Ref，仅接受该项目；管理凭据在原引用追加加密版本，不新建来源，保留本地暂停、会话撤销版本、运行配置、登录路径和 Realm 发布设置

#### Scenario: 重新授权目标失效
- **WHEN** 原 Integration 被删除或替换，或其项目不在新授权范围
- **THEN** 拒绝写入新授权，不通过新建相同 Key 的来源继续处理

#### Scenario: Auth0 M2M 发现
- **WHEN** 管理员提供固定 Tenant 范围的 Auth0 M2M 凭据
- **THEN** 平台使用短期 Management API Token 读取 Connections、Applications 和 Connection-Client 关系，且不把 M2M Secret 返回给浏览器

#### Scenario: 管理授权失效
- **WHEN** refresh token、PAT 或 M2M 管理凭据失效
- **THEN** Integration 标记为需要重新授权或管理检查未知，保留安全快照和已发布运行路径，不删除身份记录

### Requirement: Provider Runtime Probe

系统 SHALL 允许 Provider 通过低权限 Runtime Probe 检查公开运行能力。Probe SHALL 返回 ready、disabled 或 unknown、能力明细、检查时间、有效期、配置指纹和安全原因码。Probe 结果 SHALL NOT 等同于真实用户认证成功。

#### Scenario: Supabase Publishable Key 探测
- **WHEN** 平台使用固定 Project URL 和 Publishable Key 请求 Supabase Auth Runtime Settings
- **THEN** 平台可以记录 Google、邮箱、手机号等公开能力状态，但不读取终端用户列表或管理 Secret

#### Scenario: Probe 请求失败
- **WHEN** Probe 超时、权限不足、响应格式未知或 Provider 不支持该探测
- **THEN** 返回 unknown 或 scope_insufficient，不推断为 disabled，不清空此前的完整目录

#### Scenario: Probe 成功但试登录失败
- **WHEN** Probe 显示某 Provider 开启而真实 begin/complete 试登录失败
- **THEN** 该 Connection 不能获得发布准入，后台显示 Runtime 检查失败原因

### Requirement: Provider Method Directory

系统 SHALL 将 Management Adapter 和 Probe Adapter 的结果转换为统一 ProviderMethod，至少包含 methodKey、kind、interaction、upstreamState、signIn/signUp/recovery capabilities、观察时间和完整性范围。发现结果 SHALL NOT 自动发布 Realm Binding。

#### Scenario: 多供应商提供同一种方式
- **WHEN** Auth0、Supabase 和直连 Google 都返回 Google 方法
- **THEN** 平台返回多条可区分的 ProviderMethod，管理员逐条导入、检查、试登录和发布

#### Scenario: 部分目录
- **WHEN** Management API 返回部分结果或 Probe 只能确认部分能力
- **THEN** 平台保留历史安全快照并标记 unknown/stale/partial，不把缺项当作关闭或删除

### Requirement: 自动准备供应商运行凭据

系统 SHALL 在 Supabase OAuth 项目选择及已授权来源的 `runtime.prepare` 操作中复用已有 Publishable Key；不存在时仅创建 publishable 类型并加密保存到原 Integration。适配器返回的运行凭据 SHALL 仅供服务端 Credential Store 使用，不进入浏览器响应或审计。SHALL NOT 创建 secret 类型、使用 legacy anon/service_role 或自动发布登录方式。

#### Scenario: 已存在 Publishable Key
- **WHEN** 项目读取返回有效的 publishable 类型 Key
- **THEN** 复用并保存，不请求创建，也不要求额外的 Secrets Write

#### Scenario: 创建权限不足
- **WHEN** 项目无 Publishable Key 且授权缺 Secrets Write，或实际创建返回 403
- **THEN** 返回具体所缺 Scope、保留目录和原来源，提供重新授权动作，不要求默认手动复制 Key

#### Scenario: 创建响应丢失
- **WHEN** 创建超时或无法确认返回值
- **THEN** 返回上游不可用或待确认，不在同次操作盲目重放创建；后续请求先读取已有 Key，同一项目与授权的并发准备共享一次创建过程，不共享其他授权的权限
