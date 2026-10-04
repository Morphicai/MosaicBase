# Spec Delta

## Purpose

为系统管理员提供统一、可审计的 Provider 接入向导，支持手动填写供应商字段或使用受限管理凭据自动发现，并将两种模式安全地收敛为可被 Realm 与 C 端运行时消费的 Auth Connection。

## ADDED Requirements

### Requirement: Onboarding contract has a stable extension boundary

系统 SHALL 在 monorepo 内提供稳定、framework-neutral 的 onboarding contract/module，定义 Provider Catalog、字段 schema、discovery snapshot、Onboarding Plan、verify result、能力声明和 conformance suite。Provider adapter SHALL 先作为 monorepo module 实现该 contract；当需要跨仓复用、独立发布或第三方独立消费时，才可在不改变行为的前提下抽取为独立 package。adapter 不得直接访问 Auth DB、Platform Session 或未授权的 Secret Store。

#### Scenario: First-party adapter module
- **WHEN** 部署注册 monorepo 内的 Auth0 或 Supabase adapter module
- **THEN** Registry 校验其 contract version、provider kind、能力声明和 conformance suite，并将其作为已部署 Provider 提供给 Catalog

#### Scenario: Optional extracted adapter package
- **WHEN** 团队将已稳定的 adapter module 抽取为独立 package
- **THEN** 该 package 保持相同 contract、行为和 conformance suite，并可通过部署期 allowlist 注册

#### Scenario: Runtime package installation is forbidden
- **WHEN** 客户端或管理台提交 npm 包名、远程代码地址或动态 import 请求
- **THEN** 系统拒绝该请求，不下载、安装或执行该 package

### Requirement: Adapter compatibility and registration are explicit

每个 adapter manifest SHALL 声明稳定的 provider kind、contract version、能力集合、所需权限和安全级别。Registry SHALL 在启动或注册时拒绝 contract 不兼容、provider kind 冲突、未 allowlist 或缺少 conformance 结果的 adapter。

#### Scenario: Incompatible adapter
- **WHEN** adapter 声明的 contract major version 与平台不兼容
- **THEN** 系统拒绝启动该 adapter，并给出不含 Secret 的兼容性错误

#### Scenario: Duplicate provider kind
- **WHEN** 两个已加载 adapter 声明同一个 provider kind 且没有明确 owner/override 策略
- **THEN** 系统拒绝启动，避免 Catalog 和安全校验被覆盖

### Requirement: Provider Catalog defines provider-specific onboarding

系统 SHALL 通过部署期注册的 Provider Catalog 描述每个内置 Provider 的手动公开字段、运行时 Secret 字段、托管凭据字段、发现能力、计划能力和验证能力。客户端 SHALL 只能选择 Catalog 中已注册且当前部署允许的 Provider。

#### Scenario: Provider-specific manual form
- **WHEN** 管理员选择 Auth0、Supabase、微信或其他已注册 Provider
- **THEN** 系统展示该 Provider 自己的字段、帮助文案、敏感字段标记和校验规则，不展示不适用的通用 Secret 字段

#### Scenario: Unregistered provider is rejected
- **WHEN** 请求提交未注册或未被部署 allowlist 允许的 Provider kind
- **THEN** 系统拒绝创建 Onboarding Run，且不写入 Integration、Connection 或 Credential

### Requirement: Manual and managed modes converge to one runtime model

系统 SHALL 支持 `manual` 和 `managed` 两种接入模式；两种模式成功后 SHALL 生成相同结构的 Auth Connection、可选 Realm Binding 和浏览器公开配置，Provider Runtime 不得根据接入模式分叉认证逻辑。

#### Scenario: Manual Supabase onboarding
- **WHEN** 管理员手动填写 Supabase Project URL、issuer、JWKS URL 和 audience
- **THEN** 系统生成不要求运行时 Secret 的 Supabase Connection，并可将其绑定到选定 Realm

#### Scenario: Managed Auth0 onboarding creates multiple connections
- **WHEN** 管理员授权一个 Auth0 Tenant 的受限管理凭据并选择 Google 与数据库用户库两个上游 Connection
- **THEN** 系统为同一 Integration 生成两个可独立启停、绑定和审计的 Auth Connection

### Requirement: Unscoped onboarding targets the default C-end Realm

系统 SHALL 将未提交 `realmKey` 的手动或托管 Onboarding 绑定到平台默认 C 端 Realm。
默认 Realm 的 canonical key 为 `default-client`，默认用户目录为 `default-client-users`；其管理台显示名称 SHALL 为“默认 C端认证入口”。
Plan SHALL 显式展示这项 binding，Apply SHALL 拒绝与已预览 Realm 不同的请求。Realm 内的
`isDefault` SHALL 默认 false。

#### Scenario: Provider onboarding without a Realm selection
- **WHEN** 管理员接入 Auth0 或 Supabase，且不选择额外 Realm
- **THEN** Plan 显示将绑定到默认 C 端认证入口，Apply 创建该 binding，且不替换现有默认登录方式

#### Scenario: A Plan cannot be retargeted during Apply
- **WHEN** 管理员预览的是默认 Realm binding，却在确认 Apply 时提交另一个 Realm key
- **THEN** 系统拒绝 Apply，不创建或绑定 Provider Connection

### Requirement: Default identifiers migrate with a bounded legacy compatibility window

系统 SHALL 将历史 `legacy-client`、`legacy-client-users` 与 `legacy-local-password` 分别迁移为
`default-client`、`default-client-users` 与 `username-password`，且不得改变 Realm、Connection、
Binding、Identity 或 Session 的数字 ID。迁移窗口内，API SHALL 将旧输入和旧 Realm session claim
解析为 canonical Realm；新 SDK/Portal 默认值和新 session SHALL 使用 canonical key。

#### Scenario: Existing C-end session after identifier migration
- **WHEN** 一个仍有效的平台 session 带有 `realm=legacy-client`
- **THEN** 服务端在过渡窗口内将其解析到 `default-client` 并继续按原 Connection/session 状态验证

#### Scenario: New client configuration
- **WHEN** 新版本 SDK 或 Portal 未显式配置 Realm key
- **THEN** 它使用 `default-client`，且新创建的 session claim 使用 `default-client`

### Requirement: Username-password is an optional built-in Provider

系统 SHALL 将 `username-password` 作为 Driver 为 `local-password` 的可选内置 Provider，独立于
管理员后台认证。它只有在当前 Realm 被创建、启用和绑定后，C 端注册、用户名/邮箱/手机号密码
登录才可用；关闭或归档后这些端点 SHALL 明确拒绝，而不得改用 Realm 的另一个默认 Connection。

#### Scenario: External-only C-end application
- **WHEN** `default-client` 仅绑定启用的 Auth0 或 Supabase Connection，且没有启用 `username-password`
- **THEN** 外部 Provider 登录继续签发平台 session，C 端用户名密码注册和登录返回“用户名密码登录未启用”

#### Scenario: Built-in password is enabled later
- **WHEN** 管理员通过 Provider Catalog 创建并绑定 `username-password`
- **THEN** 本地注册和密码登录恢复可用，并且 session 记录该 Connection 的 ID

### Requirement: Provisioning credentials are separated from runtime credentials

系统 SHALL 将托管发现凭据、运行时 Provider Secret 和公开配置分开管理。Provisioning credential 与 runtime credential SHALL 只通过 write-only Credential Store 保存和解析，任何浏览器响应、公开 summary、日志和 C 端配置 SHALL 不包含 Secret 原文。

#### Scenario: Supabase public-only runtime
- **WHEN** 管理员使用手动模式接入 Supabase JWKS
- **THEN** 系统不要求或生成 Supabase Secret Key 作为运行时 Credential，仅保存固定公开 issuer/JWKS/audience

#### Scenario: Auth0 client secret is write-only
- **WHEN** 管理员提交 Auth0 Application Client Secret
- **THEN** 系统返回不透明 credentialRef 与版本，后续读取、summary 和 Connection 列表均不得回显 Client Secret

### Requirement: Managed discovery requires an auditable plan and confirmation

系统 SHALL 在任何托管 Integration 写入前生成带版本号的不可变 Onboarding Plan。Plan SHALL 列出将创建或更新的 Integration、Connection、Realm Binding、公开浏览器配置、请求的外部权限和潜在覆盖项；Apply SHALL 要求管理员确认匹配版本的 Plan。

#### Scenario: Preview before apply
- **WHEN** 托管 discovery 成功返回 Auth0 Applications 或 Supabase Projects
- **THEN** 系统只保存 discovery snapshot 和 Plan 草稿，不创建或修改运行时 Connection，直到管理员确认

#### Scenario: Stale plan is rejected
- **WHEN** 管理员确认的 Plan 版本已被重新发现或超过有效期
- **THEN** 系统拒绝 Apply，并要求重新生成 Plan

#### Scenario: External write requires explicit confirmation
- **WHEN** Plan 包含创建、更新、启用或删除供应商侧资源的动作
- **THEN** 系统将该动作单独展示为高影响操作，并拒绝无确认的自动执行

### Requirement: Onboarding validates and verifies generated connections

系统 SHALL 在 Apply 前验证 Provider-specific 字段、Secret 引用、issuer/JWKS/audience 关系和 Realm 绑定；Apply 后 SHALL 执行 Provider-specific verify，并记录成功时间、状态、配置指纹和不含 Secret 的错误摘要。

#### Scenario: Invalid Auth0 manual configuration
- **WHEN** Auth0 issuer、clientId、callback 或 clientSecret 不满足 Provider schema
- **THEN** 系统拒绝生成可用 Connection，并指出字段级错误，不写入半成品绑定

#### Scenario: Verify generated Supabase connection
- **WHEN** Supabase Connection Apply 完成且其 JWKS 可访问、签名算法/issuer/audience 校验通过
- **THEN** 系统将 Onboarding Run 标记为 verified，并允许该 Connection 作为 Realm 登录入口

#### Scenario: Verification failure is fail-closed
- **WHEN** Provider verify 失败或发现配置指纹与现有 Connection 不一致
- **THEN** 系统不启用新入口，保留失败状态和安全错误摘要供管理员修复

### Requirement: Existing Provider Connections have safe in-place editing

系统 SHALL 允许系统管理员编辑已有 Connection 的供应商公开运行配置，并可选轮换 runtime
Credential。编辑 SHALL 保持 connectionKey、driverKey、Realm binding、身份映射和 Session
引用不变。Secret 留空 SHALL 保持 Credential 不变；提交 Secret SHALL 使用同一 credentialRef
追加 write-only 版本，列表只显示 ref 和新版本。API SHALL 拒绝 publicConfig 中的 Secret，并为
generic OIDC 与 Supabase 验证必填公开字段。

#### Scenario: Rotate an Auth0 Application Client Secret
- **WHEN** 管理员编辑已绑定 Auth0 Connection，并提交新的 Application Client Secret
- **THEN** 系统在原 credentialRef 下创建新版本，更新 Connection credentialVersion，且响应、审计和后续读取均不返回 Secret 原文

#### Scenario: Correct an Auth0 callback without rotating Secret
- **WHEN** 管理员只更新 Auth0 issuer、clientId 或 callback URL，Secret 字段留空
- **THEN** 系统替换完整公开配置、保留现有 credentialRef/version 和所有 Realm binding

### Requirement: Onboarding is idempotent and preserves legacy connections

系统 SHALL 使用稳定的 Integration/Connection key 与配置指纹实现幂等 Apply。已有手动创建且没有 Integration 关联的 legacy Connection SHALL 继续可用；Onboarding 不得静默覆盖它们。

#### Scenario: Repeat same plan
- **WHEN** 管理员重复 Apply 相同版本和相同配置指纹的 Plan
- **THEN** 系统返回已有资源状态，不创建重复 Connection 或重复 Binding

#### Scenario: Conflict with existing manual connection
- **WHEN** Onboarding 目标 key 已被一个不同配置的 legacy Connection 占用
- **THEN** 系统要求管理员选择新 key、显式更新或取消，不自动覆盖原配置

### Requirement: Connection lifecycle uses reversible archival

系统 SHALL 将 Connection 区分为正式资源、测试资源和已归档资源。归档 SHALL 先停用 Connection、撤销其活跃平台会话并停用 Realm Binding；归档资源不得出现在默认 Connection 列表或 Realm 登录入口选择器。恢复 SHALL 只恢复资源可见性，Connection 与 Binding SHALL 保持停用，直到管理员显式启用。普通管理台 SHALL 不提供硬删除。

#### Scenario: Archive an inactive provider connection
- **WHEN** 管理员归档一个已停用的正式 Connection
- **THEN** 系统保留其外部身份、会话和审计历史，将资源移至归档列表，并从默认列表和登录入口选择器隐藏

#### Scenario: Archive an active provider connection
- **WHEN** 管理员归档一个仍启用的 Connection
- **THEN** 系统先执行停用与会话撤销，再完成归档，且不允许新认证事务开始

#### Scenario: Restore does not reopen login
- **WHEN** 管理员恢复一个已归档 Connection
- **THEN** 系统将其移回默认列表但保持 Connection 和 Binding 为停用状态，要求管理员单独确认启用

#### Scenario: Test resources are separated
- **WHEN** E2E 或测试预置创建 Provider Connection
- **THEN** 系统将其标记为测试资源，并在默认正式 Connection 列表中隐藏；管理员可在测试资源视图归档它

#### Scenario: Referenced connection is not hard deleted
- **WHEN** Connection 仍有外部身份、会话、认证事务或审计历史引用
- **THEN** 系统不提供或执行硬删除，保留可恢复的归档记录

### Requirement: Integration lifecycle supports safe reconciliation

系统 SHALL 保存 Integration 的 lastDiscoveredAt、lastVerifiedAt、syncStatus、configFingerprint 和 failure summary，并提供手动重新发现/重新验证入口。供应商 webhook 不得成为本变更登录成功的必要条件；若后续启用 webhook，事件必须具备签名验证和重放保护。

#### Scenario: Manual reconciliation
- **WHEN** 管理员点击重新发现或重新验证
- **THEN** 系统创建新的 Onboarding Run/Plan 版本，保留历史状态并在成功后更新 Integration 指纹

#### Scenario: Webhook is unavailable
- **WHEN** Provider 没有配置 webhook 或 webhook 暂时不可达
- **THEN** 已验证的登录 Connection 继续按固定配置工作，系统显示同步状态而不绕过认证校验

### Requirement: AI assistance cannot bypass authorization

系统 MAY 使用 AI 解释字段、总结发现结果、推荐命名和说明 Plan，但所有 discovery、apply、external write 和 verify 操作 SHALL 由服务端注册的 Provider adapter 执行，并经过权限检查与管理员确认。

#### Scenario: AI suggests a connection name
- **WHEN** AI 根据已发现的 Auth0 Connection 生成展示名称或 key 建议
- **THEN** 管理员可以修改该建议，最终写入值仍经过 Provider schema 和 Connection key 校验

#### Scenario: AI cannot apply secrets directly
- **WHEN** AI 生成包含 Client Secret、PAT 或 Supabase Secret Key 的文本
- **THEN** 系统不得将该文本直接作为 Credential 或外部 API 请求执行，必须由管理员通过受控输入和确认流程提交
