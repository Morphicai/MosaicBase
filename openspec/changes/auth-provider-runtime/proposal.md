# Proposal

## Why

Auth0 与 Supabase 的上游协议不同，但验证成功后都应进入同一身份目录和平台会话。没有统一 Driver 契约会导致每个 Provider 各自创建用户、签 token 或在业务服务中保存密钥。

## What Changes

- 新增 `@optimus/auth-provider-contract` 与 Provider Registry，统一 `begin`/`complete`/`VerifiedExternalIdentity` 生命周期及契约测试。
- 新增 Generic OIDC Driver：Discovery、JWKS、Authorization Code + PKCE、state、nonce 和精确 redirect URI 校验。
- 新增 Auth0 Connection preset；支持已存在 Auth0 SPA 在严格 audience 约束下的 access-token exchange。
- 新增 Supabase 非对称 JWT/JWKS Driver；拒绝 shared signing secret 与不受信 issuer。

## Capabilities

### New Capabilities

- `auth-provider-runtime`: Provider Registry、认证事务与统一验证结果契约。
- `oidc-client-authentication`: Generic OIDC/Auth0 的登录与 token 验证行为。
- `supabase-client-authentication`: Supabase JWT/JWKS 到平台身份的兑换行为。

### Modified Capabilities

- None.

## Impact

- 新 workspace contract 包、auth-service Provider 模块、Auth Connection 配置、JWKS 缓存和测试 IdP fixture。
