# Design

## Context

现有 Auth 控制面已经把 `AuthConnection`、`AuthRealm`、Realm binding 和 write-only Credential Store 分开，并由 Provider Runtime 消费固定配置。当前管理台仍直接要求管理员填写底层协议字段，无法表达“一个供应商账号发现多个上游登录方式”，也没有自动发现、确认、验证和后续同步的生命周期。

本变更在现有模型之上增加 Onboarding 控制面，不改变 Provider Runtime 的安全边界：运行时仍只接受已创建、已启用、已绑定的 Connection；发现凭据不会被浏览器或 C 端 SDK 使用。

## Goals / Non-Goals

**Goals:**

- 用 Provider Catalog 描述供应商能力、手动字段、运行时 Secret、托管凭据和验证动作。
- 同一向导支持手动配置与托管发现两种模式，最终生成相同的 Connection/Realm Binding。
- 支持一个 Integration 生成多个 Connection，例如 Auth0 的 Google、数据库用户库和企业 OIDC。
- 对自动发现采用 preview/plan/confirm/apply/verify 生命周期，所有写操作可审计且可重放保护。
- 管理凭据和运行时凭据分离，支持最小权限、零回显、轮换和撤销。
- 为后续 webhook/reconciliation 保存同步状态与配置指纹，但不把 webhook 作为本次登录前置条件。

**Non-Goals:**

- 本变更不重写现有 Provider Runtime、Identity Directory、Platform Session 或 SDK。
- 不允许控制台运行时下载任意 npm 包或执行模型生成的代码。
- 不自动合并同 email/手机号的内部用户，也不自动分配业务角色。
- 不在本期实现所有供应商的 Management API 写操作；Auth0/Supabase 先支持只读发现和受控验证。
- 不把 Supabase Secret Key、Auth0 M2M Secret 或用户 token 暴露给浏览器。

## Decisions

### 1. Catalog 是唯一的 Provider 能力描述

Provider Catalog 条目由部署期代码注册，至少声明：

```text
providerKind
driverKey
manualPublicSchema
manualRuntimeSecretSchema
provisioningCredentialSchema
discover(input)
plan(discovery, desiredState)
verify(connection)
```

Schema 只描述字段类型、必填性、敏感性、帮助文案和校验；真实协议逻辑仍位于受 allowlist 的 adapter。这样手动表单、自动发现结果预览、服务端校验和文档共享一份契约。

替代方案：为每个 Provider 硬编码一套 React 表单。该方案初期简单，但会使 Auth0/Supabase/微信的字段、Secret 规则和验证行为漂移，无法支持第三方扩展。

### 1.1 Monorepo module first，package extraction when needed

当前实现优先放在 monorepo 内清晰隔离的 onboarding contract/module，包含 Catalog manifest、
字段 schema、discovery snapshot、plan action、verify result、能力枚举和 conformance helpers。
这样可以先保持统一构建、统一测试和统一版本，避免在业务边界尚未稳定前引入独立发布成本。

复杂或拥有外部 API 依赖的 Provider 适配器先作为 monorepo module，例如
`auth-provider-auth0`、`auth-provider-supabase`；它们只实现 contract，不直接访问 Auth DB、
Session 或 Credential Store。只有当 adapter 需要跨仓复用、独立发布或第三方独立消费时，
才抽取为独立 package，例如 `@optimus/auth-provider-auth0`，并保持同一 contract 与测试。

简单内置 Provider 可以暂时与 API 一起发布，但其模块边界和导出接口必须具备可提取性，
以便未来无行为变化地抽取。控制台只能选择已部署的 `providerKind`，不得提交 npm 包名、
远程代码地址或要求服务运行时安装依赖。

### 2. Integration 与 Connection 分层

`AuthProviderIntegration` 表示管理员拥有或授权的平台账号，例如一个 Auth0 Tenant 或 Supabase Project。`AuthConnection` 仍表示一个可被 Realm 选择的登录入口。Integration 可以产生多个 Connection，但一个 Connection 只能引用一个 Integration 的运行时配置。

```text
Integration(auth0-tenant)
  ├─ Connection(auth0-google)
  ├─ Connection(auth0-password)
  └─ Connection(auth0-enterprise)
```

手动模式可以没有 Integration，直接创建 Connection；托管模式必须有 Integration。该设计避免把管理 API Key 错当成用户登录凭据，也避免一个 Tenant 的多个登录入口互相覆盖。

### 3. 双模式统一到 Onboarding Run

手动与托管都创建一个短生命周期 `OnboardingRun`：

```text
draft → collecting → planned → awaiting-confirmation → applying → verifying → completed
                                                     └────── failed / cancelled
```

手动模式在字段提交后直接进入 `planned`；托管模式先执行 discovery，再生成同一份 plan。Plan 是不可变快照，列出将创建/更新的 Integration、Connection、Realm Binding、公开浏览器配置和所需权限。Confirm 必须携带 plan version，防止管理员确认过期计划。

### 4. Secret 分为三种用途

| 类别 | 例子 | 所有权 | 保存方式 |
|---|---|---|---|
| Provisioning credential | Auth0 Management API、Supabase scoped PAT/OAuth | Integration | write-only Credential Store，短期解析 |
| Runtime credential | Auth0 Application `clientSecret`、微信 `appSecret` | Connection | 现有 write-only Credential Store |
| Public config | issuer、JWKS URL、audience、clientId | Connection/Realm | 普通数据库字段，可展示 |

Supabase JWKS 手动模式没有 Runtime credential。Provisioning credential 不能自动复制成 Runtime credential；只有 Provider adapter 明确声明且 Plan 展示时才允许生成。

### 5. AI 只负责解释与编排，不拥有额外权限

AI Native 体验由结构化 adapter 提供：AI 可以解释缺失字段、推荐 Connection 命名、总结 discovery 结果和生成 plan 文案，但实际 `discover/plan/apply/verify` 都由服务端固定代码执行。Apply 需要管理员确认和权限检查；任何外部写操作必须单独列在 Plan 中。

### 6. 同步先做 pull/reconciliation，webhook 后置

第一阶段保存 `lastDiscoveredAt`、`lastVerifiedAt`、`configFingerprint`、`syncStatus` 和错误摘要，支持管理员手动“重新发现/重新验证”。Webhook receiver、签名校验、重放保护和异步 reconciliation 作为后续扩展，不阻塞登录主链路。

### 7. 数据模型与所有权

新增实体建议：

- `auth_provider_integration`: provider kind、mode、owner scope、credentialRef、状态和最后同步信息。
- `auth_onboarding_run`: actor、integration/run mode、状态、expiresAt、planVersion、failure summary。
- `auth_onboarding_plan`: runId、version、资源变更摘要、公开配置预览、权限请求摘要、confirmedAt/appliedAt。
- `auth_provider_catalog` 不入库；由部署期 Registry 提供，数据库只保存 providerKind/driverKey 引用。

Connection 增加可选 integrationId 和 configFingerprint；Realm/Binding 复用现有表。所有表使用 TypeORM migration；SQLite 由 synchronize 建表，MySQL 走迁移。

### 7.1 Connection 生命周期：停用、归档与测试资源

Connection 不做普通硬删除，因为它被外部身份映射、平台会话、认证事务和审计记录引用。
新增 `resourceKind`（`standard` / `test`）、`archivedAt` 与 `archivedBy`：

```text
standard enabled → disabled → archived
test             → disabled → archived
archived         → restored disabled → explicit enabled
```

归档操作内部先调用现有停用逻辑，撤销 session 并关闭 binding，再写入归档信息。恢复只清除
归档标记，不自动启用认证入口。默认摘要只返回未归档的 standard Connection；测试资源和归档
资源由专用维护视图读取。E2E 脚本创建的资源必须明确传入 `resourceKind=test`，不再依赖名称
猜测；历史名称包含 `e2e` 的本地测试资源可由管理员手动归档。

Credential 不随 Connection 自动删除，因为一个 credentialRef 可被多个 Connection 引用。
硬清理只作为未来保留期/后台运维任务，在所有引用和审计要求都满足后处理，不在普通 UI 暴露。

### 7.2 默认 C 端 Realm 是未归属 App 的收敛点

平台默认 C 端 Realm、用户目录与内置用户名密码 Connection 的 canonical key 分别为
`default-client`、`default-client-users` 与 `username-password`；实现 Driver 保持
`local-password`。手动和托管 Onboarding 未提交 `realmKey` 时，必须绑定 `default-client`，
Plan 必须显式展示该 binding，确认时拒绝事后替换。`isDefault` 仅表示 Realm 内的默认登录
方式，默认 false。

`legacy-client`、`legacy-client-users` 与 `legacy-local-password` 是历史 key。数据库 migration
迁移它们的唯一键而不改变任何数字 ID、binding、身份映射或 session 关联；API 在一个明确的
过渡窗口把旧输入映射为 canonical key，使旧 SDK、Portal 环境变量和带旧 Realm claim 的 session
继续可用。新签发的 session 必须使用 canonical Realm key。创建额外 Realm 仍为高级多 App
运维能力，后续 App 模型会拥有/选择 Realm，而不是让日常 Provider 接入理解底层拓扑。

### 7.3 用户名密码是可选内置 Provider

`username-password` 与 Auth0、Supabase、微信或手机号一样，是 Realm 上可启用、停用和归档的
登录方式。它不要求外部 Secret，但必须通过 Provider Catalog 正常创建/绑定；默认安装可以只有
Realm 和用户目录而没有该 Connection。C 端注册、用户名/邮箱/手机号+密码登录仅在当前 Realm
存在已启用、已绑定的 `local-password` Connection 时开放，否则返回明确的“用户名密码登录未启用”。

本地密码登录签发 session 时必须解析这个实际 Connection，而不是使用 Realm 的任意默认 binding；
refresh 使用原 session 的 Connection ID。因此关闭或归档用户名密码方式不会把本地登录错误归属
到 Auth0/Supabase。管理员后台账号认证独立于 C 端 Connection，始终不受此开关影响。

### 7.4 已有 Connection 的安全编辑

Connection key、Driver、Realm binding 和外部身份映射都是稳定引用，日常编辑不得改变它们。系统
管理员可以编辑供应商语义化的完整公开运行配置（例如 Auth0 issuer/clientId/callback），并可选地
提交新的 runtime Secret。Secret 留空表示保留现有版本；提交新值时，Credential Store 在同一
`credentialRef` 下追加版本，Connection 仅更新安全的 version 元数据。响应、列表和审计不回显
Secret。

编辑 API 仍拒绝 Secret 出现在 publicConfig；对已知 Driver 服务端复用完整字段约束，防止绕过
浏览器表单写入不完整的 OIDC/Supabase 配置。编辑不是外部 Provider 写操作，因此无需管理 API
权限；管理员点击明确的“保存配置”动作后直接生效，进行中的旧认证事务若使用已变更参数将
fail-closed。

### 8. Monorepo extension boundary and optional package extraction

Contract/module 先与主仓库共享版本和 CI；adapter manifest 声明 `contractVersion`、
`providerKind`、能力集合和所需权限。Registry 在启动时拒绝不兼容 contract、重复 providerKind
或未 allowlist 的 adapter。需要独立发布时，再为 module 建立独立 semver package、兼容矩阵和
发布流程；remote-provider 继续作为不希望安装代码扩展的替代方式。

## Risks / Trade-offs

- [管理凭据权限过大] → Provider-specific scope schema、最小权限提示、加密零回显、确认前展示权限、支持撤销和轮换。
- [自动发现结果过时] → Plan version、TTL、configFingerprint 和 apply 前重新验证；过期计划拒绝确认。
- [一个 Integration 生成错误 Connection] → 每个 Connection 使用稳定 key、幂等 apply、冲突时要求显式选择更新或新建。
- [AI 误导管理员] → AI 只能消费结构化 Catalog/Discovery/Plan，不可直接构造任意配置或调用外部 API。
- [扩展 module/package 引入供应链风险] → 默认使用 monorepo 固定源码；独立 package 只接受部署期锁定版本、签名/审核和 contract conformance 检查，禁止运行时安装。
- [webhook 状态漂移] → 本期只承诺手动 reconciliation；后续 webhook 必须签名校验、重放保护和异步队列。
- [迁移与旧 Connection 兼容] → integrationId 可空；已有手动 Connection 视为 legacy/manual，继续由现有控制面管理。
- [误归档生产入口] → 归档显示会撤销会话和隐藏入口的明确确认；恢复后仍保持停用，避免一次误点重新开放登录。

## Migration Plan

1. 先注册 Catalog、schema 和只读 discovery adapter，不改变现有管理台行为。
2. 增加 TypeORM migration 与 API read-only summary，验证旧 Connection 可正常读取。
3. 增加 Onboarding Run/Plan 的 preview/confirm/apply/verify API，默认 feature flag 关闭写入。
4. 在 Auth Console 增加新向导，保留高级手动 Connection 表单作为 fallback。
5. 使用 Auth0/Supabase 测试租户跑手动和托管两条 E2E；确认生成的 Connection 与现有 Runtime 闭环一致。
6. 开启默认向导，旧表单标记为高级模式；失败时可通过 run rollback 或禁用新 Integration，不删除已有 Connection。

## Open Questions

- 第一版托管发现是否只做 Auth0/Supabase，还是同时开放微信开放平台的只读发现；不影响本期数据模型。
- Integration ownerScope 在多开发者组织上线前继续使用 system，还是提前启用 organization scope；不影响手动模式。
