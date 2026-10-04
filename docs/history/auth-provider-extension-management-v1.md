> 历史副本：以下描述此前的管理 OAuth/上游设置方案；当前实现见 [Provider 协议](../AUTH_PROVIDER_EXTENSION_PROTOCOL.md)。

# Provider 管理扩展：历史方案

> 2026-10-02 后续目标已收敛为插件接入、公开探测和已有认证消费，见 [开发方案](auth/designs/AUTH_PROVIDER_CONSUMPTION_PLAN.md)。本文的管理 OAuth/上游设置读写是此前设计及后续可选增强；目前实现尚未按新方案调整，不应继续据此要求首期管理授权。

> 状态：技术方案，当前未全部实施。本文把现有 Provider Contract、Onboarding Adapter 和 Runtime Driver 收敛为可扩展的协议边界。
>
> 目标：平台可以接入 Supabase、Auth0、Better Auth、Keycloak 和其它经审核的 Provider；供应商管理界面通过部署期 React 组件登记扩展，平台保持账号归属与业务 Session 的控制权。
>
> 行为规范：[AUTH_PROVIDER_EXTENSION_SPEC.md](auth/designs/AUTH_PROVIDER_EXTENSION_SPEC.md)。

## 1. 背景与目标

平台的核心职责是保存业务用户、决定身份归属并签发平台 Session。供应商只提供两类能力：

1. **运行时认证能力**：证明本次登录对应的外部身份。
2. **管理面能力**：读取供应商实例配置、发现可用登录方式、检查运行配置，并在已授权范围内校验和更新上游认证设置。

这两类能力不能合并成一个接口。Supabase 可以通过 Management OAuth 授权，Auth0 Tenant 配置通常通过 M2M Client Credentials 读取；二者的授权方式不同，但都应输出平台统一的发现结果和认证结果。

## 2. 设计原则

### 2.1 平台核心拥有最终状态

Provider Adapter 不能创建或修改以下平台对象：

- `ClientUser`
- `ExternalIdentity`
- `CanonicalIdentity`
- Platform Session
- 业务权限
- 业务表

Runtime Adapter 返回经过验证的身份结果；Management Adapter 返回安全配置与操作结果。RCAM、用户创建、跨 Provider 关联、Session 签发和权限检查由平台完成。

### 2.2 Interface 描述协议，Adapter 实现协议

```text
Interface  = 稳定输入、输出和安全约束
Adapter    = 某个 Provider 对 Interface 的实现
Registry   = 部署期按 providerKind / driverKey 注册和查找 Adapter
Core       = 调用 Interface，不感知 Provider 内部 API
```

### 2.3 管理授权与运行时登录分离

Supabase OAuth 管理授权、Auth0 M2M 管理凭据、Supabase Publishable Key、Auth0 Login Application Secret 都属于不同凭据。

- 管理凭据用于已声明且已授权的发现、检查与上游设置读写。
- 运行凭据只用于实际认证。
- 每类凭据使用独立 Credential Store 引用。
- 凭据原文不进入前端、公开配置、日志和统一身份结果。

### 2.4 扩展在部署期注册

控制台不能动态下载和执行 npm 包。第三方 Provider 以部署期安装的扩展包注册，经过 allowlist、契约测试和安全审查后才能被运行时使用。

## 3. 现有 Interface

### 3.1 `AuthProviderConnection`

运行时的一条具体登录路径。

```ts
interface AuthProviderConnection {
  connectionId: string;
  connectionKey: string;
  driverKey: string;
  publicConfig: Record<string, unknown>;
  integrationId?: string;
  configFingerprint?: string;
  secrets?: Record<string, string>;
}
```

约束：

- `publicConfig` 只允许白名单配置。
- `secrets` 只在 Auth 服务内部解析，不能从 Controller、SDK 或公开配置返回。
- `configFingerprint` 用于绑定试登录证据和发布版本。

### 3.2 `AuthProviderTransaction`

一次认证事务的服务端范围。

```ts
interface AuthProviderTransaction {
  transactionId: string;
  realmKey: string;
  connectionId: string;
  driverKey: string;
  createdAt: Date;
  expiresAt: Date;
  context: Record<string, unknown>;
}
```

事务会固定 Realm、Domain、Connection、Driver、方法、nonce、state、PKCE verifier 和配置指纹。事务上下文不能放原始密码、供应商 Token 或其它长期凭据。

### 3.3 `AuthProviderBeginResult`

统一表达不同的登录交互。

```ts
interface AuthProviderBeginResult {
  kind: "redirect" | "challenge" | "credential-request";
  authorizationUrl?: string;
  challenge?: Record<string, unknown>;
  transactionContext?: Record<string, unknown>;
}
```

### 3.4 `AuthProviderDriver`

运行时认证协议。

```ts
interface AuthProviderDriver {
  readonly driverKey: string;

  begin(
    connection: AuthProviderConnection,
    transaction: AuthProviderTransaction,
  ): Promise<AuthProviderBeginResult>;

  complete(
    connection: AuthProviderConnection,
    transaction: AuthProviderTransaction,
    input: Record<string, unknown>,
  ): Promise<VerifiedExternalIdentity>;

  completeAccessToken?(
    connection: AuthProviderConnection,
    transaction: AuthProviderTransaction,
    input: Record<string, unknown>,
  ): Promise<VerifiedExternalIdentity>;
}
```

当前实现包括 `generic-oidc`、`local-password`、`supabase-jwks`、`supabase-google`、Remote 和测试 Driver。

### 3.5 `VerifiedExternalIdentity`

Provider Adapter 的统一身份输出。

```ts
interface VerifiedExternalIdentity {
  connectionId: string;
  issuer: string;
  subject: string;
  authenticatedAt: Date;
  expiresAt?: Date;
  evidence: {
    protocol: string;
    algorithm?: string;
    accessTokenType?: string;
  };
  canonicalIdentity?: {
    issuer: string;
    subject: string;
    proof: string;
  };
  verifiedEmail?: VerifiedContactProof;
  verifiedPhone?: VerifiedContactProof;
  profile?: Record<string, unknown>;
}
```

其中：

- `issuer + subject` 表示当前供应商身份。
- `canonicalIdentity` 只有经过平台准入的 Adapter 才能提供。
- `verifiedEmail` / `verifiedPhone` 是本次认证产生的证明，不是展示资料。
- `profile` 只允许白名单展示字段。

平台在接受结果前执行敏感字段检查、时间检查、来源检查和证明准入；Provider 不能自行决定跨账号合并。

## 4. 现有 Onboarding Interface

### 4.1 `OnboardingFieldDefinition`

描述后台配置字段，供后台动态生成表单。

```ts
interface OnboardingFieldDefinition {
  key: string;
  label: string;
  type: "string" | "url" | "secret" | "select" | "number" | "boolean";
  required?: boolean;
  public?: boolean;
  help?: string;
  placeholder?: string;
  options?: Array<{ value: string; label: string }>;
  defaultValue?: string | number | boolean;
  advanced?: boolean;
  readOnly?: boolean;
  disabled?: boolean;
}
```

### 4.2 `OnboardingAdapterManifest`

描述 Provider 的来源类型、运行方式、管理能力和配置字段。

```ts
interface OnboardingAdapterManifest {
  providerKind: string;
  driverKey: string;
  contractVersion: string;
  sourceKind: "integration" | "direct" | "local";
  capabilities: Array<
    "manual" | "managed" | "discover" | "verify" | "external-write"
  >;
  minimumProvisioningScopes?: string[];
  managementIdentityFields?: string[];
  runtimeMethods?: Record<string, RuntimeMethodDescriptor>;
  sourcePublicFields?: OnboardingFieldDefinition[];
  manualPublicFields: OnboardingFieldDefinition[];
  runtimeSecretFields: OnboardingFieldDefinition[];
  provisioningCredentialFields: OnboardingFieldDefinition[];
}
```

Manifest 是声明，不是执行权限。声明了 `discover` 不代表平台会自动允许外部写操作；声明的 Scope 也必须在运行时校验。

### 4.3 当前 `OnboardingAdapter`

```ts
interface OnboardingAdapter {
  readonly manifest: OnboardingAdapterManifest;

  validateManual(input: Record<string, unknown>): OnboardingValidationResult;

  normalizeManual(
    input: Record<string, unknown>,
  ): OnboardingNormalizedConfig;

  normalizeSource?(
    input: Record<string, unknown>,
  ): OnboardingNormalizedConfig;

  discover?(
    credentials: Record<string, string>,
    context: { publicConfig: Record<string, unknown> },
  ): Promise<OnboardingDiscoverySnapshot>;
}
```

它当前同时承担配置表单、字段校验、配置标准化和管理发现。作为第一版可用，但不是最终扩展协议；下一阶段应把 `discover`、OAuth 和运行时探测拆为独立 Management Adapter。

## 5. Provider Extension Protocol v1

### 5.1 总体接口

```ts
interface AuthProviderExtension {
  readonly manifest: ProviderExtensionManifest;
  readonly config?: ProviderConfigAdapter;
  readonly runtime?: AuthProviderDriver;
  readonly management?: ProviderManagementAdapter;
  readonly conformance: ProviderConformanceSuite;
}
```

一个 Provider 可以只有管理能力、只有运行能力，或同时拥有两者。

### 5.2 `ProviderConfigAdapter`

```ts
interface ProviderConfigAdapter {
  validate(input: Record<string, unknown>): OnboardingValidationResult;

  normalize(input: Record<string, unknown>): OnboardingNormalizedConfig;

  describe(): OnboardingAdapterManifest;
}
```

核心能力：

1. 描述配置字段。
2. 校验输入格式和必填字段。
3. 区分公开配置和运行 Secret。
4. 生成稳定的配置指纹。
5. 拒绝未知字段、任意 URL 和不安全配置。

### 5.3 `ProviderManagementAdapter`

```ts
interface ProviderManagementAdapter {
  readonly capabilities: ManagementCapability[];

  authorize?(input: ManagementAuthorizeInput):
    Promise<ManagementAuthorizeResult>;

  exchangeCallback?(input: ManagementCallbackInput):
    Promise<ManagementGrant>;

  refresh?(grant: ManagementGrant):
    Promise<ManagementGrant>;

  revoke?(grant: ManagementGrant):
    Promise<void>;

  discover(
    grant: ManagementGrant,
    context: ManagementContext,
  ): Promise<OnboardingDiscoverySnapshot>;

  probe?(input: RuntimeProbeInput):
    Promise<ProviderProbeResult>;
}
```

管理能力：

```ts
type ManagementCapability =
  | "oauth2"
  | "pat"
  | "m2m-client-credentials"
  | "runtime-probe"
  | "managed-discovery"
  | "token-refresh"
  | "token-revoke";
```

Adapter 的管理能力不应直接返回 Token 给 Controller。授权结果应交给核心 Credential Store 保存，Adapter 只使用受控的 `ManagementGrant`。

### 5.3.1 上游设置与可选 React 管理面板

目标方案采用统一容器、Provider 自定义组件和现有 Management Adapter 的设置能力。组件在部署期按 `providerKind + adminPanelKey` 登记，随后台构建发布；平台提供安全 Integration 上下文、授权状态、固定范围的 API client 和普通 props/回调。父应用收到变化通知后重新读取服务端，不接受组件直接赋予已验证或已发布状态。

第一批由我们编写 Supabase Google 与固定业务回调的管理组件。Management Adapter 增加可选读取、修改校验和更新能力；设置 API 提供读取、无写入预览、保存及读回验证。普通设置不新增持久化审批 Plan。已有 Secret 只返回存在性，新 Secret 仅作为受保护写入输入；所有界面与 CLI 使用相同的服务端校验。

本地管理只覆盖选定的常用方式，第一批为 Google；其余方式保留可识别的状态并提供当前项目的供应商后台入口。链接由部署登记的控制台地址与固定来源范围生成，不携带 Token/Secret。外部配置后通过“同步状态”重新读取；本地管理支持、上游开启、Runtime 支持和项目发布分别显示，不承诺覆盖供应商全部管理功能。

本轮不建设通用表单生成引擎、远程界面加载或事件总线。React 组件是可信的同上下文扩展，独立部署和安全隔离需要后续单独设计。详细设计和执行顺序见 [管理面板实施设计](retired-changes/auth-provider-management-panels/design.md) 与 [任务清单](retired-changes/auth-provider-management-panels/tasks.md)。设置接口与 Supabase 组件已实现，真实回调写入已通过；Google 写入/登录尚未验收。实际边界见 [验收](auth/records/AUTH_PROVIDER_MANAGEMENT_ACCEPTANCE_2026-10-02.md)，扩展接入见 [React 组件说明](../AUTH_PROVIDER_ADMIN_COMPONENTS.md)。

### 5.4 `OnboardingDiscoverySnapshot`

所有 Provider 的管理发现都转换为统一目录：

```ts
interface OnboardingDiscoverySnapshot {
  providerKind: string;
  scope: {
    projectRef?: string;
    tenantDomain?: string;
  };
  discoveredAt: string;
  expiresAt: string;
  complete: boolean;
  methods: ProviderMethod[];
  resources: ProviderResourceDescriptor[];
  warnings: string[];
  redacted: true;
}
```

`ProviderMethod` 描述用户可以选择的登录路径：

```ts
interface ProviderMethod {
  methodKey: string;
  kind: string;
  interaction: "redirect" | "credential-request" | "challenge";
  displayName: string;
  upstreamState: "enabled" | "disabled" | "unknown";
  capabilities: {
    signIn: boolean;
    signUp: boolean;
    recovery: boolean;
  };
}
```

后台和 SDK 只消费 `ProviderMethod`，不消费 Supabase 的 `external_google_enabled` 或 Auth0 的 `google-oauth2`。

## 6. 三类 Adapter 的核心职责

### 6.1 Runtime Adapter

负责：

- 开始认证交互。
- 验证 OAuth code、JWT、密码、OTP 或远程证明。
- 验证 issuer、audience、nonce、PKCE、签名和时间。
- 返回 `VerifiedExternalIdentity`。

不负责：

- 创建平台用户。
- 签发平台 Session。
- 自动合并账号。
- 读取业务权限。

### 6.2 Management Adapter

负责：

- 生成管理授权地址。
- 交换和刷新管理授权 Token。
- 读取供应商项目、Tenant、Application 或 Auth 配置。
- 输出登录方式目录。
- 读取运行时探测结果。
- 标记授权过期、权限不足和同步失败。

不负责：

- 直接创建 `Connection`。
- 自动发布到 Realm。
- 未声明管理写入操作或未获得相应权限时修改供应商配置。已声明的普通设置更新需展示安全差异，保存时重新校验范围、输入与配置版本，执行后读回；复杂资源操作的高影响 Plan 不在当前 Google/回调设置实现范围内。

### 6.3 Probe Adapter

负责低权限、无管理面的运行时检查，例如：

- Supabase `/auth/v1/settings`。
- JWKS 可达性和格式检查。
- OIDC discovery 可达性。
- 固定 issuer 和 callback 校验。

Probe 只能输出 `enabled`、`disabled`、`unknown` 和原因码，不能把一次探测当成完整管理目录。

## 7. Supabase 与 Auth0 的实现映射

### 7.1 Supabase

```text
Runtime Driver:
  supabase-google
  supabase-jwks

Management Adapter:
  OAuth2
  Runtime Probe
  PAT fallback
  Managed Discovery
```

推荐优先使用 Supabase OAuth Connect：

1. 管理员点击连接。
2. Supabase OAuth 授权。
3. 通过 PKCE 和 state 完成回调。
4. 平台保存 refresh token 引用。
5. 读取项目列表和 Auth 配置。
6. 生成 `ProviderMethod` 和 `Connection` Plan。

Supabase OAuth 的 Scope 至少需要 Projects Read 和 Auth Read；自动读取 Publishable Key 需要 Secrets Read；项目没有时自动创建还需要 Secrets Write。管理 OAuth 和终端用户的 Google OAuth 是两条不同链路。

### 7.2 Auth0

```text
Runtime Driver:
  generic-oidc

Management Adapter:
  m2m-client-credentials
  Manual configuration
  Managed Discovery
```

Auth0 管理发现流程：

1. 管理员在 Auth0 Tenant 创建 M2M Application。
2. 为该 Application 授权 Management API 只读 Scope。
3. 平台服务端使用 Client Credentials 获取短期 Access Token。
4. 读取 Connections、Applications 和 Connection-Client 关系。
5. 输出统一 `ProviderMethod`。

Auth0 的用户登录授权不能替代 Tenant 管理授权；用户授权 Token 和 Management API M2M Token 必须分开。

## 8. 凭据与状态模型

```text
AuthProviderIntegration
├── managementMode
├── managementCredentialRef
├── managementScopes
├── managementStatus
├── managementExpiresAt
├── runtimeCredentialRef
└── discoverySnapshot
```

凭据原则：

- OAuth access token 和 refresh token 通过 `AuthCredentialService` 加密保存。
- Auth0 M2M Client Secret 加密保存。
- Supabase Publishable Key 作为运行凭据保存或通过运行时探测获得。
- `publicConfig` 只存 URL、issuer、projectRef、clientId 等非 Secret 信息。
- 前端只能看到已连接、权限不足、已过期、需要重新授权等状态。

OAuth state、PKCE verifier 和一次性 callback 使用现有 `AuthStateStoreService`；持久审计使用 `AuthTransactionEntity`，不保存原始授权码或 Token。

### 8.1 管理 OAuth 的浏览器衔接

- 管理员通过 `POST /api/auth/onboarding/oauth/supabase/start` 发起授权。服务端等待 state 保存成功后返回授权地址，并设置短期 HttpOnly、SameSite=Lax 浏览器绑定 Cookie。
- Supabase 回调是浏览器跳转，不携带管理员 Bearer。固定回调只接受匹配的 state 和浏览器绑定，重新检查发起管理员仍为有效超级管理员，再原子消费 state、交换 code 和读取项目。
- 回后台的地址只携带一次性项目选择句柄；项目列表和选择接口仍要求管理员 Bearer，并检查操作人、流程阶段和已授权项目范围。轮询不延长有效期。
- 选择项目后固定 Project Ref、项目 origin、issuer/JWKS、业务回调与显示名称；管理 Token 在短期服务端缓存中交接，持久保存到加密 Credential Store。管理回调与终端用户登录回调是不同接口。
- 原来源重新授权使用同一 start 接口的 `integrationKey` 参数。服务端把原 Integration ID/Key 与 Project Ref 固定在授权流程中；授权结果仅允许该项目，回调、项目列表和保存时重新检查目标存在且未被替换。发现更新必须命中原 Integration，不得因原来源被删除而新建替代来源。
- 重新授权沿用原管理凭据引用并追加加密版本，保留原运行配置、暂停状态、会话撤销版本、登录路径和 Realm 发布设置。自动获取运行 Key 后通过独立运行凭据配置步骤保存；管理授权变更本身不发布登录方式。
- start 与 callback 必须共享浏览器 Cookie 主机；当前本地后台代理和 API 均使用 localhost。生产部署需通过同域代理或明确配置跨域 Cookie/CORS。
- 请求日志同时对 URL query 与结构化字段脱敏，禁止记录 code、state、PKCE、Token 和 Cookie 原文。
- 自动准备运行凭据先通过 `GET /v1/projects/{ref}/api-keys?reveal=true` 读取；存在有效 Publishable Key 时直接复用（`secrets:read`）。不存在时 `POST` 同一接口，仅创建 `type=publishable`（额外需要 `secrets:write`），加密保存到原 Integration。
- `ProviderManagementAdapter.prepareRuntimeCredential(token, context)` 为可选服务端能力：返回仅供 Credential Store 使用的字符串映射；Controller、组件和审计只获取布尔状态。OAuth 项目选择和已有来源的 `runtime.prepare` 共用此实现，已有运行凭据不自动轮换。
- 实际读取 403 提示 Secrets Read，创建 403 返回 `scope_insufficient` / `requiredScope=secrets:write` 并引导为原来源重新授权。保留发现结果，不把未知错误当作缺权限。只接受 `type=publishable` 与 `sb_publishable_`，不使用 legacy anon/service_role，也不创建 secret。
- 同项目与同管理授权的进行中准备共享一次过程，不共享其他授权权限。创建响应丢失返回待确认；后续先读已有 Key，不盲目重复创建。供应商缺少幂等保证时，不宣称跨实例恰好一次。准备成功仍需真实试登录才能发布。

### 8.2 OAuth App 的使用范围

OAuth App 属于提供连接入口的平台部署。发布后，其他开发者可授权其自己的 Supabase 组织和项目，无需提供该 App 的 Client Secret。独立部署通常注册自己的 App、固定回调和服务端凭据。部署期 Provider Extension 注册与用户对 Supabase 管理权限的授权是两个独立步骤。

本地 `pnpm dev:auth` 通过 mx-env 注入 API 包的 `.env.local`，并在存在时加载根目录 `.env.auth-e2e.local`。可用 `AUTH_DEV_ENV_FILE` 指定其它本地配置文件；只配置 key 来源，不复制或记录值。

参考：[Supabase OAuth Integration](https://supabase.com/docs/guides/integrations/build-a-supabase-oauth-integration)、[API Keys 读取](https://supabase.com/docs/reference/api/v1-get-project-api-keys)、[API Key 创建与 secrets:write](https://supabase.com/docs/reference/api/v1-create-project-api-key)。

## 9. 注册与扩展流程

第三方开发者实现一个独立扩展包：

```text
@optimus/auth-provider-example
├── manifest.ts
├── config.adapter.ts
├── runtime.adapter.ts
├── management.adapter.ts
├── probe.adapter.ts
└── conformance.spec.ts
```

注册步骤：

1. 实现 `AuthProviderExtension`。
2. 注册 manifest、Runtime Driver 和 Management Adapter。
3. 通过 Provider allowlist。
4. 运行统一 conformance suite。
5. 验证敏感字段、重放、过期、SSRF、Scope 和 URL 白名单。
6. 部署期注册到 `ProviderExtensionRegistry`。

动态下载 npm 包、让 Provider 直接访问 Auth DB、让 Provider 直接签发平台 Session 都不在协议范围内。

## 10. Conformance Suite

每个扩展至少验证：

### Runtime

- 成功认证返回完整 `VerifiedExternalIdentity`。
- 过期事务被拒绝。
- state、nonce、PKCE 或签名错误被拒绝。
- 重放被拒绝。
- 输出不包含密码、Token、Secret 或内部 Session。
- issuer、audience、connection 和配置指纹不可被输入覆盖。

### Management

- Scope 不足返回明确的 `scope_insufficient`。
- 授权码只能消费一次。
- refresh token 轮换和失效可识别。
- 管理接口超时返回 `unknown`，不误报 `disabled`。
- 发现结果只包含脱敏的 ProviderMethod 和资源摘要。
- 管理发现不能自动发布 Realm 或自动创建业务用户。

## 11. 当前代码到目标协议的迁移

### 第一阶段：冻结已有 Runtime Contract

- 保持 `AuthProviderDriver` 和 `VerifiedExternalIdentity` 作为 Runtime v1。
- 扩展 `methodKind`，支持 `microsoft`、`apple`、`github`、`email_otp`、`phone_otp` 等。
- 将 `canonicalIdentity.proof` 从固定枚举逐步改为经核心 allowlist 校验的 Provider Proof Type。

### 第二阶段：拆分 Onboarding Adapter

将当前 `OnboardingAdapter` 拆为：

```text
ProviderConfigAdapter
ProviderManagementAdapter
ProviderProbeAdapter
```

`ProviderOnboardingRegistry` 改为部署期 Extension Registry。

### 第三阶段：移除供应商分支

- 移除 `AuthManagedDiscoveryService` 中的 `providerKind === "supabase"` 特殊执行分支。
- 用通用 `OnboardingPlanExecutor` 执行 Provider 返回的 Plan。
- 父应用读取 Manifest 和 ProviderMethod，通过部署期注册表加载 Provider 自定义管理组件；供应商表单位于对应组件内，父应用不堆叠 Provider 判断分支。

### 第四阶段：实现管理 OAuth

- 先接入 Supabase OAuth Connect。
- 再接入 Supabase runtime probe。
- Auth0 保持 M2M Management API，并补齐 Scope、Token 生命周期和 Connection-Client 专用接口。
- Better Auth 和标准 OIDC 先支持手动配置。

## 12. 不在本次抽象范围内的内容

- 不抽象 ClientUser、RCAM 和平台 Session。
- 不允许 Provider 自定义平台账号合并规则。
- 不允许 Provider 决定平台权限。
- 不把供应商内部 User ID 当作平台主键。
- 不把管理发现结果直接当作真实登录成功证据。
- 不因为某个 Provider 支持注册，就默认开放平台注册。

## 13. 方案结论

最终扩展边界为：

```text
Provider Extension Protocol
├── Manifest：声明能力和配置字段
├── Config Adapter：验证和标准化配置
├── Management Adapter：OAuth / PAT / M2M / Discovery
├── Probe Adapter：低权限运行时探测
├── Runtime Driver：完成真实身份认证
└── Conformance Suite：验证安全与行为契约
```

第三方开发者实现 Provider Extension，并可登记独立的 React 管理组件。父应用通过统一容器和管理接口承载组件；平台保留身份归属和业务 Session 的最终控制权。
