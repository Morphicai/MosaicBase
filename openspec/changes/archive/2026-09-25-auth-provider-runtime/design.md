# Design

## Context

Provider Runtime 依赖核心变更提供 Realm、Connection、Secret Resolver、Redis transaction 和身份目录。

## Goals / Non-Goals

**Goals:** 建立可测试的 Provider contract，并以 OIDC/Auth0 和 Supabase 验证两类主流上游协议。

**Non-Goals:** 不支持微信、手机号或任意第三方扩展；不让 SDK 直接持有 Provider Secret。

## Decisions

### Driver 仅产出已验证身份

Orchestrator 管 transaction，Directory 管用户，Session Service 管 token。Driver 不能跨边界，防止厂商特化逻辑进入授权和业务层。

### OIDC 与 Supabase 采用不同输入形态

OIDC 使用后端 callback/code exchange；Supabase 接受已配置项目的用户 JWT exchange。两者共享最后的 VerifiedExternalIdentity，因此业务不受差异影响。

当前实现将事务状态放在核心 `AuthStateStoreService`（底层只依赖 Cache contract 的原子能力），
并以 `AuthProviderRuntimeService` 统一执行 Realm/Connection binding 校验、Driver 完成验证、
身份目录映射和平台 session 签发。Driver 的返回值只允许 `VerifiedExternalIdentity`，不向
调用方回传外部 token。JWKS 通过可选共享 Cache contract 缓存，未知 `kid` 才执行一次受控刷新。

对于 Auth0 SPA，Runtime 仅在 Connection 已声明 `accessTokenAudience` 且 Driver 实现
`completeAccessToken` 时调用该分支；其它 OIDC Connection 仍只接受授权码。Provider 结果可带
`expiresAt`，session service 以它限制平台 access/refresh session，刷新时对 sid session 重新做
audience、token use、Realm、Connection 和撤销状态检查。

Supabase JWKS Driver 的默认算法白名单是 `RS256` 与 `ES256`：前者兼容旧的 RSA
项目签名键，后者兼容 Supabase 当前 ES256/P-256 signing key。它不是泛化的“接受 JWKS
声明的任意算法”；管理员若在 Connection 配置 `algorithms`，该配置会进一步收窄白名单。

Auth0 的数据库/社交 Connection 选择可由管理员在平台 Auth Connection 的公开配置中固定为
`connection`。Runtime 只在生成 `/authorize` 时透传这个固定值；客户端请求不能传入或覆盖它，
从而既支持非默认 Auth0 用户库，也不打开用户可任选上游库的入口。

Provider 的公开 HTTP 面只有三条：realm-scoped `begin`、transaction-scoped `complete` 与固定
OIDC callback。`begin` 将 OIDC `state` 另存为一次性 state→transaction 映射；callback 消费该
映射再消费 transaction。完成后控制器仅写入 HttpOnly Cookie，不将平台或外部 token 写入 JSON。

## Risks / Trade-offs

- [JWKS key rotation] → 缓存按 kid 刷新并在未知 kid 时受控重取。
- [OIDC callback 攻击] → state、nonce、PKCE、精确 redirect URI 和一次性 transaction。

## Migration Plan

先在隔离 Realm 使用测试 JWKS/OIDC fixture 验收，再启用实际 Connection；Connection 可随时停用并撤销其 session。
