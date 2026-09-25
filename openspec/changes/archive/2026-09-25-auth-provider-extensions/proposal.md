# Proposal

## Why

开发者可能有自有用户库、遗留 SSO 或专有认证协议，但不能让任意 npm 包在认证中心运行，也不能让扩展获得平台 JWT 或管理员身份签发权。

## What Changes

- 新增可独立版本化的 Provider extension contract 与 conformance test suite。
- 支持部署期 allowlist 的受审核 npm Driver。
- 支持远程 Provider microservice，使用服务身份和 `identity:assert` grant 返回验证后的外部身份。
- 增加超时、幂等事务、审计、脱敏和信任注册要求。

## Capabilities

### New Capabilities

- `auth-provider-extension`: 受信 npm Driver 与远程 Provider 的注册、信任、验证和审计边界。

### Modified Capabilities

- `service-trust-grants`: 增加仅供受信 Provider 使用的 `identity:assert` grant。

## Impact

- 新 workspace contract 包、Service-Ops/grant、服务身份 SDK、开发者扩展文档与样例微服务。
