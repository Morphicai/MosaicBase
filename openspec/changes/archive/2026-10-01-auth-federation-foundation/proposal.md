# Proposal

## Why

平台已有 RCAM/Session，却只有 Google 的部分可信锚点；私有跳转协议和 HS256 用户 proof 原型增加维护成本。先建立标准联邦认证和按来源证明准入，以本地可重复验证完成基础，不依赖真实第三方凭据。

## What Changes

- 交互式认证优先标准 OIDC Code/PKCE；使用成熟 OIDC/JOSE 实现并固定版本，不自行实现 JOSE。
- 必要 Remote 凭据证明采用供应商独立私钥/JWKS，服务身份授权与用户证明分开；不新增私有 redirect/ticket OAuth。
- 扩展受审核供应商账号锚点，保持 Domain、固定 RP 范围、正式别名唯一和冲突拒绝。
- **BREAKING**：更新 Contract/Remote sample 与仓库调用方，替换未集成旧协议形状；删除旧 /assert 调用与兼容委托。SDK 的平台 begin/complete 不等于供应商端点。
- 首批只 Google/现有原生凭据；Microsoft 模型可扩展但本变更不实现它。真实外部验收独立记账。

## Capabilities

### New Capabilities

- `provider-credential-assertion`: 必要 Remote 凭据流程的独立签名、固定上下文和重放边界。

### Modified Capabilities

- `auth-provider-runtime`: 标准 OIDC 的固定事务、验证与本次认证时间。
- `auth-provider-extension`: 标准 IdP 扩展与 Remote 的独立用户证明授权。
- `client-identity-directory`: 经审核的来源锚点和供应商账号，邮箱变化与冲突边界。

## Impact

auth-provider-contract、optimus-api 的 providers/目录、remote-sample、必要调用方及统一迁移；不修改内部服务 token 签名方式，不创建 Better Auth 服务。依据 docs/AUTH_BROKER_FINAL_DESIGN.md。与方法管理变更分别交付；Better Auth 试点在此基础上接入。
