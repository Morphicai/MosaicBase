# Proposal

## Why

当前 Auth Console 直接暴露 Credential、Issuer、JWKS、Client ID 等底层字段，要求系统管理员理解每个供应商的协议细节，容易把管理凭据、运行时 Secret 和浏览器公开配置混在一起。Auth0、Supabase 以及后续微信/手机号接入需要一个统一、可审计的引导式配置入口，同时保留专家用户的手动配置能力。

## What Changes

- 新增 Provider Catalog：为每个内置 Provider 声明手动配置 schema、运行时 Secret schema、托管发现能力、校验与验证动作。
- 在当前 monorepo 内新增 framework-neutral onboarding contract/module，允许第一方和审核通过的第三方按统一契约扩展 Provider；只有出现跨仓复用、独立发布或第三方独立消费的明确需求时，才将 module 无行为变化地抽成独立 package。
- 新增 Provider Onboarding 向导，支持 `manual` 与 `managed` 两种模式；两种模式最终生成同一套 Auth Connection/Realm Binding。
- 新增托管 Integration Account：以 OAuth 或受限管理 API 凭据连接 Auth0、Supabase 等供应商，用于发现项目、Tenant、Application 和上游 Connection。
- 新增可审查 Onboarding Plan：自动发现结果必须先展示待创建/更新的 Connection、Realm、浏览器公开配置与权限影响，管理员确认后才能写入。
- 新增统一验证与健康状态：配置保存后执行 Provider-specific verify，记录状态、时间、错误摘要和配置指纹，但不保存外部用户 token。
- 将现有“Secret payload”降级为高级兼容模式；普通向导按供应商语义展示字段，Supabase JWKS 手动模式不要求运行时 Secret。
- 默认 C 端 Realm、用户目录和内置用户名密码方式采用 `default-client`、`default-client-users`、`username-password` 作为 canonical key；旧 `legacy-*` key 仅在明确的过渡窗口内由服务端兼容解析。
- 用户名密码作为可选内置 Provider，而不是所有 C 端应用的强制默认登录方式；未启用时注册/密码登录显式关闭，外部 Provider 不依赖它签发平台 session。
- 为后续 webhook/reconciliation 预留 Integration 同步状态与事件审计边界；本次不把供应商 webhook 作为登录闭环前置条件。
- 扩展 module/package 必须通过统一契约、能力声明和 conformance suite；禁止控制台填包名后运行时安装、下载或执行任意 npm 包。

## Capabilities

### New Capabilities

- `guided-auth-provider-onboarding`: Provider Catalog、手动/托管双模式、Integration Account、发现计划、确认应用与配置验证。

### Modified Capabilities

- None. 现有 `auth-provider-runtime`、`auth-admin-console` 与 `client-auth-sdk` 的运行时契约不改变；新能力只负责生成和维护它们已经消费的 Connection/Realm 配置。

## Impact

- `optimus-ui`：新增引导式 Provider 集成流程、手动字段表单、发现结果预览、验证/健康状态与高级模式入口。
- `optimus-api`：新增 Catalog/Onboarding/Integration 控制面、Provider-specific discovery adapters、计划确认与审计；复用现有 Credential Store、Auth Connection、Realm 与 Session 服务。
- Auth 数据模型：新增 Integration、Onboarding Plan/Run、发现快照和同步状态的 TypeORM entity/migration。
- Provider 适配：Auth0 Management API、Supabase Management API/OAuth 或 PAT 仅用于受控发现与可选配置；运行时 Provider 仍只使用固定 Connection 配置。
- Monorepo workspace：新增 onboarding contract/adapter module、allowlist 注册入口与第三方扩展示例；独立 package 发布作为按需的后续提取路径。
- SDK/Portal：不新增供应商协议逻辑；继续消费已生成的 Realm/Connection 和公开浏览器配置。
- 安全：管理凭据与运行时凭据分离、零回显、最小权限、确认后写入、审计和 fail-closed。
