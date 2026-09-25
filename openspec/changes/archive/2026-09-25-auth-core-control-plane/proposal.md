# Proposal

## Why

平台当前只有本地 C 端账号与无状态 client JWT，外部账号记录又缺少验证、归属、会话撤销和密钥管理边界。没有核心控制面，后续接入任意 Provider 都会把配置、密钥和身份语义散落到业务服务。

## What Changes

- 新增 Auth Realm、Identity Domain、Auth Connection、外部身份和平台 session 的数据与管理边界；本期由系统管理员管理，预留未来 owner scope。
- 新增 Secret Resolver 与 write-only credential reference，支持 Connection 密钥写入、轮换、审计和零回显。
- 新增身份目录与用户主动绑定流程；外部身份以 Identity Domain、Connection、issuer、subject 唯一，禁止按 email 自动合并。
- **BREAKING**：新 C 端 session 带 realm、audience、`sid` 并可撤销；外部身份会话不再使用平台独立 refresh token 无限续期。
- 将内部 token introspection 改为服务身份与 grant 保护的接口；当前匿名路径仅保留迁移兼容。
- 为认证事务、会话撤销、OTP/PKCE 状态和限流引入 Redis 前置能力。

## Capabilities

### New Capabilities

- `auth-control-plane`: Auth Connection、Realm、Identity Domain、Secret reference 与管理权限。
- `client-identity-directory`: 外部身份到内部 ClientUser 的稳定映射与用户主动绑定。
- `client-session-management`: realm-scoped、可撤销的 C 端平台会话。

### Modified Capabilities

- `auth-introspection`: 将 client token 自省收敛为受服务身份保护、检查 session 状态的内部能力。
- `unified-auth-chain`: C 端 Cookie 会话支持由多种认证方式建立，且不越过外部身份有效期。

## Impact

- optimus-api 的 ClientUser、Auth、Guard、migration、Redis/Secret 配置与 L2 server-sdk。
- 新增 Auth 管理 API，后续管理员界面和第三方开发者控制面以此为唯一配置入口。
