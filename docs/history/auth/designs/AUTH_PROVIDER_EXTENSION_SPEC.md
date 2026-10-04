# Optimus Auth Provider Extension Specification

> 当前默认插件/公开探测行为已按 [auth-provider-probe-consumption](../../../../openspec/changes/archive/2026-10-04-auth-provider-probe-consumption/specs) 实施，实际结果见 [验收记录](../records/AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md)。本文件下方管理 OAuth/上游写入章节属于此前规范及后续增强，不是首期运行前提；通用身份、Session 和秘密边界仍有效。整个变更待外部真实认证验收后归档。

> 状态：目标规范，当前已实现范围见文末与实际验收记录。Provider 自定义 React 管理面板和设置 API 已实现，已验收真实回调写入；整个变更仍有未验收任务，见 [auth-provider-management-panels](../../retired-changes/auth-provider-management-panels/proposal.md) 与 [实际验收](../records/AUTH_PROVIDER_MANAGEMENT_ACCEPTANCE_2026-10-02.md)。
>
> 相关设计：[Provider Extension Protocol](../../../AUTH_PROVIDER_EXTENSION_PROTOCOL.md)；现有 OpenSpec：[auth-provider-extension](../../../../openspec/specs/auth-provider-extension/spec.md)、[provider-method-reconciliation](../../../../openspec/specs/provider-method-reconciliation/spec.md)。

## 1. 规范范围

本规范定义以下能力：

- Provider 扩展的部署期注册和 allowlist。
- Runtime Driver 的认证事务和身份证明输出。
- Config Adapter 的字段描述、校验和标准化。
- Management Adapter 的 OAuth、PAT、M2M、发现、Token 生命周期与已授权上游设置读写。
- 部署期 Provider React 管理组件接入与父应用上下文/刷新边界。
- Probe Adapter 的低权限运行时探测。
- Provider Method Directory 的统一输出和状态合并。
- 凭据、权限、审计和扩展 Conformance 约束。

本规范不定义：

- ClientUser、RCAM 和平台 Session 的供应商实现。
- 供应商内部数据库或用户模型。
- 允许 Provider 自己签发平台 Session 的能力。
- 控制台动态下载和执行任意扩展代码。

规范中的 `MUST`、`SHALL` 表示强制要求，`SHOULD` 表示默认要求，`MAY` 表示可选能力。

## 2. Extension 注册

### Requirement EXT-REG-1：部署期注册

系统 SHALL 只加载构建或部署期明确注册的 Provider Extension。Provider `providerKind` 和 Runtime `driverKey` SHALL 通过 allowlist 校验。

#### Scenario：未注册 Driver

- **WHEN** Connection 引用当前部署未注册或未允许的 Driver
- **THEN** 系统拒绝启动该 Connection 的认证事务，并且不执行该扩展代码

#### Scenario：重复注册

- **WHEN** 两个扩展注册相同的 `providerKind` 或 `driverKey`
- **THEN** 注册失败，应用不得以注册顺序覆盖已有扩展

### Requirement EXT-REG-2：版本化契约

Extension Manifest SHALL 声明 `contractVersion`。平台 SHALL 在注册时校验版本格式和平台支持范围；不兼容版本 SHALL 被拒绝。

#### Scenario：契约版本不支持

- **WHEN** 扩展声明的平台不支持的契约主版本
- **THEN** 平台拒绝注册并给出版本原因，不创建可执行 Connection

### Requirement EXT-REG-3：扩展边界

Provider Extension SHALL 只能通过公开 Provider Contract 与平台交互，不能直接访问 Auth 数据库、Credential Store 原文、ClientUser 或平台 Session 签发接口。

#### Scenario：扩展尝试直接创建用户

- **WHEN** Provider Runtime 或 Management Adapter 尝试绕过平台目录创建 ClientUser 或 Session
- **THEN** 平台扩展接口不提供该能力，业务流程不得因此成功

## 3. Runtime Driver

### Requirement EXT-RUNTIME-1：统一认证事务

Runtime Driver SHALL 实现 `begin` 和 `complete`。`begin` SHALL 只返回 `redirect`、`challenge` 或 `credential-request` 之一，并绑定平台创建的事务上下文。

#### Scenario：跳转登录

- **WHEN** Connection 被发布且 Runtime 配置有效
- **THEN** Driver 返回供应商授权地址，地址使用平台固定事务、回调、state、nonce 和 PKCE 上下文

#### Scenario：内置凭据登录

- **WHEN** Provider 是平台内置密码方式
- **THEN** Driver 只返回允许的标识类型和密码限制，不返回账号存在性、密码哈希、速率限制状态或平台 Token

### Requirement EXT-RUNTIME-2：证明输出

认证成功时 Runtime Driver SHALL 只返回 `VerifiedExternalIdentity`。结果至少包含 `connectionId`、`issuer`、`subject`、可信认证时间和 `evidence.protocol`。

#### Scenario：认证成功

- **WHEN** Provider 返回有效且与事务匹配的认证证明
- **THEN** 平台收到统一身份结果，随后由 RCAM 决定 ClientUser 归属；Driver 不创建业务账号和平台 Session

### Requirement EXT-RUNTIME-3：安全验证

OIDC/JWT/Remote Driver SHALL 验证签名、允许算法、issuer、audience/azp、时间、state、nonce、PKCE 和一次性消费状态。浏览器输入不得覆盖 issuer、JWKS、Driver、Connection 或配置指纹。

#### Scenario：证明被替换

- **WHEN** code、state、nonce、issuer、audience、签名、Connection 或配置指纹与事务不匹配
- **THEN** 认证失败且不签发平台 Session

#### Scenario：事务重放

- **WHEN** 已消费、过期或失败的事务再次完成
- **THEN** 平台拒绝请求且不重复执行凭据验证或身份归属

### Requirement EXT-RUNTIME-4：敏感输出禁止

Provider 身份结果、公开目录、SDK 响应和审计 SHALL NOT 包含密码、OAuth access token、refresh token、Client Secret、管理 Token、JWT 原文或供应商 Cookie。

#### Scenario：Provider 返回 Token 字段

- **WHEN** Driver 输出包含不在白名单中的 token-bearing 字段
- **THEN** 平台在接受身份或签名之前拒绝该结果

## 4. Config Adapter 与 Manifest

### Requirement EXT-CONFIG-1：字段声明

Config Adapter SHALL 通过 Manifest 声明公开字段、运行 Secret、管理凭据字段、默认值、帮助文案和字段类型。后台 SHALL 根据 Manifest 生成配置表单，不能通过供应商名称硬编码字段含义。

#### Scenario：新 Provider 配置

- **WHEN** 已注册扩展声明新的 `OnboardingFieldDefinition`
- **THEN** 后台能够展示、校验和保存该字段，而无需新增 Provider 专用页面

### Requirement EXT-CONFIG-2：配置标准化

Config Adapter SHALL 将输入拆分为 `publicConfig` 和 `runtimeSecret`。公开配置 SHALL 经过 URL、issuer、Project/Tenant 标识和字段 allowlist 校验；Secret SHALL 只能进入 Credential Store。

#### Scenario：未知配置字段

- **WHEN** 管理请求包含 Manifest 未声明的字段
- **THEN** 请求被拒绝，不写入 Integration、Connection 或 Credential

### Requirement EXT-CONFIG-3：不可变身份范围

Integration 一旦创建并产生 Connection，Provider 身份范围（例如 Supabase Project Ref、Auth0 Tenant Domain）和运行应用标识 SHALL 不能被编辑为另一个来源。需要切换来源时创建新 Integration。

#### Scenario：尝试更换 Project/Tenant

- **WHEN** 已有关联 Connection 的 Integration 被修改为另一个 Project Ref 或 Tenant Domain
- **THEN** 平台拒绝修改并要求创建新的 Integration

## 5. Management Adapter

### Requirement EXT-MGMT-1：能力声明

Management Adapter SHALL 声明自己支持的管理能力：

```text
oauth2 | pat | m2m-client-credentials | runtime-probe |
managed-discovery | token-refresh | token-revoke
```

平台 SHALL 只调用 Adapter 声明的能力，不能根据 Provider 名称猜测授权流程。

#### Scenario：Provider 只支持手动配置

- **WHEN** Adapter 未声明 `managed-discovery`
- **THEN** 后台显示手动配置路径，不显示自动同步按钮

### Requirement EXT-MGMT-2：OAuth 授权

支持 OAuth 的 Management Adapter SHALL 使用 Authorization Code + PKCE、一次性 state、固定 redirect URI 和服务端 Token Exchange。access token、refresh token 和授权 Scope SHALL 通过 Credential Store 受保护保存。

#### Scenario：管理员点击连接

- **WHEN** 管理员点击 Provider 的连接授权按钮
- **THEN** 平台创建短期授权事务并跳转供应商授权页；供应商回调后平台校验 state 和 PKCE，再保存管理授权引用

#### Scenario：授权被拒绝

- **WHEN** 管理员拒绝授权或回调包含 OAuth error
- **THEN** Integration 保持未连接状态，不创建可用方法，不写入半成品 Token

#### Scenario：外部浏览器回调

- **WHEN** Provider 浏览器跳转回固定管理回调，且请求不带管理员 Authorization 头
- **THEN** 平台通过短期 HttpOnly Cookie 绑定浏览器，校验一次性 state 和发起管理员当前权限；校验失败不交换 Token，也不消耗另一浏览器的有效 state

#### Scenario：授权后的项目选择

- **WHEN** 管理员选择授权结果中的项目
- **THEN** 平台只接受发起管理员和列表内项目，固定项目身份范围和显示名称，加密保存管理凭据；错误操作人和错误项目不消耗原选择流程，轮询不延长有效期

#### Scenario：自动获取运行凭据权限不足

- **WHEN** 配置发现成功，但读取 Publishable Key 的 Secrets Read 权限不足
- **THEN** 保留 Integration 和发现结果，提示补齐 Secrets Read 后重新授权原来源；不使用 anon/service_role/Secret Key 替代，不自动发布 Realm Binding

#### Scenario：项目没有 Publishable Key

- **WHEN** API Keys 读取成功，但项目只提供 legacy anon/service_role 或没有 Publishable Key
- **THEN** 通过 Secrets Write 自动创建 publishable 类型并加密保存；实际创建 403 返回 `scope_insufficient` 与 `requiredScope=secrets:write` 并引导重新授权；不得把成功读取误报为 Secrets Read 权限不足，已有运行凭据不得因准备失败被移除或误报缺失

#### Scenario：已接入来源缺少运行凭据时导入 Google

- **WHEN** 已有固定 Integration 的 Google 方法已被部署支持，但该来源尚无共享运行凭据
- **THEN** 允许先导入待配置路径，并返回准确缺项与下一步；不能试登录或发布，重复导入复用原路径，补齐来源凭据并通过配置检查后即可发布，真实试登录为可选验收

#### Scenario：API Keys 读取失败

- **WHEN** API Keys 返回 401、403、网络异常或未知格式
- **THEN** 分别返回重新授权、权限不足或上游不可用的原因；保留配置发现结果和已有运行凭据，不以缺 Key 代替所有错误

#### Scenario：原来源重新授权

- **WHEN** 管理员对现有 Supabase 来源重新授权，包括更新 OAuth App 凭据后重连
- **THEN** 平台固定原 Integration ID/Key 和 Project Ref，仅允许授权原项目；管理凭据在原引用追加加密版本，不新建 Integration，保留暂停状态、会话版本、运行配置、登录路径与项目发布设置

#### Scenario：重新授权目标被删除或替换

- **WHEN** 授权流程中的原来源不存在、Integration ID 被替换或项目不在新授权范围
- **THEN** 平台拒绝保存新授权，不以相同 Key 重建来源，也不写入新凭据

### Requirement EXT-MGMT-2A：未消费来源清理

平台 SHALL 允许管理员删除没有用户身份、provider-account canonical 锚点或用户会话的供应商来源。仅配置登录方式、项目发布、归档或试登录记录 SHALL NOT 阻止此类来源清理；相关本地路径、绑定、认证事务、接入计划及不再被引用的凭据版本一并事务删除。上游项目/OAuth App、Realm/Domain、用户和操作审计 SHALL 保留。有用户关系的来源 SHALL 拒绝删除，且迟到同步不得重新创建已删除来源。

#### Scenario：无用户的已配置来源

- **WHEN** 来源已配置或发布登录方式，但没有对应用户关系
- **THEN** 可以删除来源及本地配置，保留上游项目、用户目录和项目

#### Scenario：来源已有用户

- **WHEN** 来源的当前/归档路径或 provider-account 锚点关联用户身份或用户会话
- **THEN** 返回明确原因并保留所有记录，不执行删除

### Requirement EXT-MGMT-3：Token 生命周期

Management Adapter SHALL 区分短期 access token 和可刷新授权。Token 过期、Scope 不足、用户撤销授权、刷新失败 SHALL 转换为明确管理状态，并保留最近安全发现快照。

#### Scenario：刷新授权失败

- **WHEN** refresh token 失效或授权被撤销
- **THEN** Integration 标记为 `reauthorization_required`，后台显示重新授权入口；不删除已存在的身份和 Connection

### Requirement EXT-MGMT-4：发现结果脱敏

Management Adapter SHALL 将 Provider 管理 API 结果转换成 `OnboardingDiscoverySnapshot`。快照只能包含范围、方法、能力、资源摘要、完整性、时间和安全原因码，不得保存上游 Secret 或原始管理响应。

#### Scenario：发现登录方式

- **WHEN** 管理授权可以读取 Provider 的 Auth 配置
- **THEN** 平台得到统一 `ProviderMethod` 列表，后台显示上游状态但不显示 Provider Token 或 Secret

### Requirement EXT-MGMT-5：只读发现与外部写入隔离

`discover` 默认 SHALL 是只读操作。供应商设置写入 SHALL 声明受支持操作与所需 Scope，显示安全差异并由管理员保存；服务端 SHALL 独立校验权限、固定范围、输入与当前配置版本，执行后读回验证。普通设置不要求新增持久化审批 Plan；发现成功不得自动发布或写入上游设置。复杂资源操作的高影响 Plan 不在本轮 Google/回调管理范围内。

#### Scenario：发现新增 Google

- **WHEN** Provider 目录发现一个新的 Google 方法
- **THEN** 平台只创建待选择的目录资源，不自动创建 Realm Binding 或公开给 C 端

## 6. Probe Adapter

### Requirement EXT-PROBE-1：低权限探测

Probe Adapter SHALL 使用运行时公开配置或低权限运行凭据检查 Provider 的可达性和公开能力。Probe 不得要求高权限 Management Token 才能完成基础运行探测。

#### Scenario：Supabase Auth Settings 探测

- **WHEN** 平台持有 Supabase Project URL 和 Publishable Key
- **THEN** Probe 可以读取 Auth Runtime Settings，返回 Google、邮箱、手机号等能力的安全布尔状态

### Requirement EXT-PROBE-2：探测结果状态

Probe SHALL 只输出 `ready`、`disabled`、`unknown` 及能力细节、检查时间、有效期和原因码。

#### Scenario：网络故障

- **WHEN** Probe 请求超时、返回 401/403 或响应格式不受信任
- **THEN** 返回 `unknown` 或 `scope_insufficient`，不得推断为 `disabled`

#### Scenario：明确关闭

- **WHEN** Provider 返回完整且可信的关闭状态
- **THEN** 返回 `disabled`，并绑定实例、方法和配置指纹

### Requirement EXT-PROBE-3：探测不是认证证明

Probe 结果 SHALL NOT 被当作用户已登录、Provider Secret 正确、Connection 已分配给应用或跨 Provider 身份证明。

#### Scenario：Probe 成功但 OAuth 失败

- **WHEN** Provider Settings 显示 Google 开启，但真实试登录失败
- **THEN** 登录路径保持未发布或标记为配置失败；Probe 不能替代 Runtime 验证，试登录失败只作为可选验收结果

### Requirement EXT-PROBE-4：Probe 不读取终端用户账号

Probe SHALL NOT 为了判断登录方式读取终端用户列表、密码、邮箱明文或身份关联记录。用户管理属于独立的 Provider Admin 能力，不属于方法发现。

## 7. Method Directory 与发布

### Requirement EXT-DIRECTORY-1：统一方法目录

Provider 方法 SHALL 转换为统一 `ProviderMethod`，至少包含：

- `methodKey`
- `kind`
- `interaction`
- `displayName`
- `upstreamState`
- `capabilities.signIn/signUp/recovery`

#### Scenario：多条同类路径

- **WHEN** Supabase、Auth0 和直连 Google 同时存在
- **THEN** 平台返回多条可区分的 ProviderMethod，SDK/UI 不强制合并为一个 Google

### Requirement EXT-DIRECTORY-2：发现不等于发布

新方法、Probe 成功或 Management Discovery 成功 SHALL NOT 自动发布到 Realm。发布必须经过本地 Connection、Realm Binding、配置指纹和 Runtime/配置准入；真实试登录不再是强制条件。

#### Scenario：方法发现成功

- **WHEN** Provider 返回 Google enabled
- **THEN** 后台允许管理员导入、检查、试登录并发布；C 端在发布前看不到该方法

### Requirement EXT-DIRECTORY-3：部分目录保持未知

部分目录、权限不足、超时或空响应 SHALL NOT 被当成完整空目录。平台保留上次安全快照，标记 `unknown/stale/partial`，并禁止自动删除已有身份或方法选择。

## 8. 凭据与安全边界

### Requirement EXT-SEC-1：凭据分层

平台 SHALL 区分：

- Management OAuth/PAT/M2M 凭据
- Runtime Publishable Key 或 Client Secret
- Provider 用户 Token
- 平台 Session Token

这些凭据不得共享 Credential Ref 或混入同一个公开配置对象。

### Requirement EXT-SEC-2：服务端秘密

Management Adapter 和 Runtime Adapter 的 Secret 只能在服务端解析。浏览器、SDK `public-config`、ProviderMethod、日志和审计 SHALL NOT 返回 Secret 原文。

### Requirement EXT-SEC-3：来源和证明隔离

Management Discovery 的权限 SHALL NOT 自动授予 `canonicalIdentity`、`verifiedEmail` 或 `verifiedPhone` 的证明资格。身份锚点和联系方式证明必须由 Runtime Adapter 的本次认证证据产生，并通过核心 allowlist。

### Requirement EXT-SEC-4：部署期扩展

Provider Extension SHALL 在部署期通过 Registry 注册；平台 SHALL NOT 根据数据库字段下载或热加载任意 npm 包。

## 9. Conformance 验收

### Runtime Conformance

每个 Runtime Driver SHALL 验证：

1. 成功认证返回完整 `VerifiedExternalIdentity`。
2. 过期事务、错误 state、错误 nonce、错误 audience、错误 issuer 和错误签名被拒绝。
3. 事务重放被拒绝。
4. 输出不包含密码、Token、Secret 或平台 Session。
5. Driver 不能自行创建 ClientUser 或平台 Session。

### Management Conformance

每个 Management Adapter SHALL 验证：

1. 缺少 Scope 时返回 `scope_insufficient`。
2. OAuth callback 只接受匹配 state 和 PKCE 的一次性 code。
3. refresh 失败能转换为 `reauthorization_required`。
4. 发现结果经过脱敏和完整性标记。
5. 发现不会自动发布 Realm。
6. Provider 范围发生变化时拒绝复用旧 Integration。

### Probe Conformance

每个 Probe Adapter SHALL 验证：

1. 能返回 `ready`、`disabled`、`unknown`。
2. 网络故障、权限不足和格式错误不会误报 `disabled`。
3. 探测不需要读取用户列表。
4. 探测结果不能替代真实登录试验。
5. 结果包含检查时间、有效期、原因码和配置指纹。

## 10. 验收场景

### Supabase OAuth

- 管理员点击“连接 Supabase”。
- 完成 Supabase OAuth 授权。
- 平台列出管理员可访问的 Project。
- 管理员选择 Project。
- 平台读取 Auth 配置并生成方法目录。
- 管理员导入 Google，完成试登录，再发布到 Realm。
- OAuth refresh 失效时后台显示重新授权，不删除已有 Connection。

### Supabase Probe

- 只有 Project URL 和 Publishable Key。
- Probe 读取 Runtime Settings。
- 能显示 Google、邮箱、手机号的启用状态。
- 不读取终端用户列表。
- Probe 成功但真实登录失败时，路径仍不能发布。

### Auth0 M2M

- 管理员提供 Tenant Domain、M2M Client ID 和 Secret。
- 平台使用 Client Credentials 获取 Management API Token。
- 读取 Connections 和 Applications。
- 使用专用 Connection-Client 关系接口判断方法是否分配给指定 Login Application。
- 管理 API 失败显示 unknown，不清理旧快照。

### 第三方扩展

- 第三方实现 Manifest、Config、Runtime 或 Management Adapter。
- 扩展通过 allowlist 和 Conformance Suite。
- 后台自动显示配置字段和方法目录。
- C 端只看到已发布的统一 Connection。
- 扩展不能访问 Auth DB、平台 Session 或其它 Provider Secret。

## 11. 当前实现与差距

当前已实现：

- `AuthProviderDriver`
- `VerifiedExternalIdentity`
- `OnboardingFieldDefinition`
- `OnboardingAdapterManifest`
- `OnboardingAdapter`
- 部署期 Provider Registry
- Management Discovery 的 Supabase/Auth0 初步实现
- Provider Method Directory 和发布准入
- 独立 `ProviderManagementAdapter`/`ProviderProbeAdapter` 契约与 Supabase/Auth0 管理实现
- Supabase OAuth 浏览器绑定、项目选择、加密保存与真实 Token Refresh
- Supabase Runtime Settings Probe
- Contract 层的 Extension Registry 与 Conformance fixtures

仍需实施：

- Management Token 的标准化权限不足、撤销和 Reauthorization 状态；Supabase 原 Integration 的重连入口已实现并通过真实浏览器授权、加密凭据版本轮换与 API Keys 读取验收。
- 把 Extension Registry/Manifest 的通用管理能力完整接入 Nest 和后台操作；当前 OAuth Connect 入口仍有供应商专用接线。
- Supabase 真实 Google 写入/登录、管理面板其余边界场景仍需验收；上游设置读取/预览/更新与 React 容器已经实现，回调实际写入通过，详见 [实施任务](../../retired-changes/auth-provider-management-panels/tasks.md)。
- 未实现本地管理的认证方式提供固定来源范围的供应商后台入口与同步动作，不要求覆盖全部第三方表单；外部导航不构成登录或发布验收证据。
- 扩展 `methodKind` 和 Proof Type 的可注册范围。

真实验收与未覆盖场景见 [AUTH_PROVIDER_EXTENSION_ACCEPTANCE_2026-10-01.md](../records/AUTH_PROVIDER_EXTENSION_ACCEPTANCE_2026-10-01.md)。完整生命周期未完成前不归档变更。

## 2026-10-02 目标交互协议 review

Runtime 的公开协议使用三类 interaction：`redirect`、`credential-request`、`challenge`。Provider Adapter 返回供应商能力目录和安全方法描述；平台公开 `connectionKey`、交互和必要 Policy，不公开内部 Driver 名称。供应商已经开启但当前没有 Runtime 的方式仍显示在管理能力目录中，不能发布；多个供应商的同类跳转方式可以共享平台的 redirect/PKCE 调度逻辑。
