# Proposal

> 2026-10-02 后续范围：统一插件边界、低权限探测与已有认证消费由 [auth-provider-probe-consumption](../../../../openspec/changes/archive/2026-10-04-auth-provider-probe-consumption/proposal.md) 承接。本文管理生命周期/OAuth 增强的未完成项暂缓；已实施部分与历史证据保留，原提案不代表当前首期接入必须走管理授权。

## Why

Provider 运行时 Driver、后台配置和管理发现目前已有多个局部契约，但管理授权、低权限探测和第三方扩展注册仍混在 Onboarding Adapter 与供应商分支中。继续增加 Supabase OAuth、Auth0 M2M 或其它 Provider 会复制安全逻辑并扩大供应商耦合。

## What Changes

- 增加版本化 Provider Extension Contract，将 Config、Runtime、Management 和 Probe 能力分开。
- 为 Management OAuth/PAT/M2M、Token 生命周期和低权限 Runtime Probe 定义统一接口与状态。
- 将 Supabase `/auth/v1/settings` 探测和 Supabase Management OAuth 接入统一能力模型。
- 将 Auth0 Connection/Application 发现保留为 M2M Management Adapter，并移除管理服务中的 Provider 特殊执行分支。
- 让后台表单、方法目录和扩展注册由 Manifest 驱动；Provider 扩展只在部署期 allowlist 注册。
- **BREAKING**：内部 Onboarding Adapter 接口从“配置+发现”过渡到拆分后的扩展接口；项目未上线，不保留旧内部别名。

## Capabilities

### New Capabilities

无。扩展协议增强已有 Provider 能力。

### Modified Capabilities

- `auth-provider-extension`：增加 Config、Management、Probe 扩展契约、凭据边界和 Conformance 要求。
- `provider-method-reconciliation`：增加 Probe 状态、管理授权状态和发现结果到方法目录的统一映射要求。

## Impact

影响 `packages/auth-provider-contract`、Provider Registry、Onboarding/Management 服务、Credential Store、Auth 状态缓存、Supabase/Auth0 适配器、后台配置页面、认证方法目录和扩展测试。新增 Supabase OAuth App 部署配置；不改变 ClientUser、RCAM、平台 Session 或 C 端 SDK 公共认证模型。
