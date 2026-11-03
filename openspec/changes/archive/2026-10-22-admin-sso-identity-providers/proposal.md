# Proposal

## Why

管理后台当前只支持账号+密码+altcha 一种登录方式,没有多身份源入口。2026-10-21 已决策(见[迭代方向 2026-10-21](../../../docs/public-build/ITERATION_DIRECTION_20261021.md)):管理端 SSO 优先于 C 端 SSO——管理员应能通过飞书等现有企业身份源登录管理后台。平台侧只做 RP(接入外部身份源),不在本变更内对外提供 IdP 能力。

C 端已有完整的多身份源框架(Realm/Connection/Driver/Integration、密钥库、事务与吊销),但模型注释与实现均限定"C 端入口",管理端账号体系(op_sys_user)与该框架完全脱节。本变更把统一认证链扩展到管理端入口,而不是另造一套平行栈。

## What Changes

- 新增**管理域认证入口**:Realm 增加管理端入口域概念,管理后台的 SSO 登录事务走统一 Provider Runtime(Driver 验证身份、state/nonce/PKCE、回调),完成后面向管理端签发会话。
- 新增**管理员身份链接模型**:管理员账号不自动注册;SSO 身份必须链接到超管预先创建的管理员账号(预授权绑定/首次登录绑定流程二选一或组合,设计阶段定)。身份冲突、未预授权、权限不足、映射异常返回明确的中英文错误,不建立会话。
- 新增 **feishu-web Driver**:飞书 OAuth2 授权码 + userinfo 的非 OIDC 形态,按 wechat-web 先例实现内置 Driver;预留钉钉/企业微信同构扩展点。真实飞书应用凭据联调单独排期(外部账号依赖),fixture/本地 IdP 先行验收。
- 管理端登录页在管理域发布了 SSO 来源时展示对应入口;后台认证管理界面支持管理域来源的配置、发布、启停,沿用密钥只写不读与 revision 冲突语义。
- 管理端 SSO 建立的会话与密码登录会话**同权同责**:同一 sid/credentialVersion 吊销语义、同一 UnifiedAuthGuard ADMIN 模式、同一登录保护限流;管理员自助改密/被重置/停用时,其 SSO 链接身份同时失效。
- 明确排除:C 端 SSO 暂缓不动;平台对外 IdP(OIDC Provider/JWKS/动态注册)不做;auth-service-extraction 维持延期,本变更落在 optimus-api 内,未来随其整体搬迁。

## Capabilities

### New Capabilities

- `admin-sso-authentication`: 管理端经外部身份源的 SSO 登录——管理域 Realm 入口、管理员身份链接与预授权策略、feishu-web Driver、登录入口展示、异常处理与验收边界。

### Modified Capabilities

- `admin-browser-session`: 新增需求——SSO 建立的管理会话与密码会话具有相同的服务端状态、吊销与自省语义;身份源停用/吊销时按既有入口覆盖规则失效。
- `auth-control-plane`: 新增需求——控制面支持管理域 Realm 的创建、绑定与发布,管理域与 C 端域隔离,不互相接受对方的认证请求。
- `unified-auth-chain`: 新增需求——管理端 SSO 入口复用统一认证链(Provider 验证身份、平台统一映射并签发 HttpOnly Cookie 会话),管理端前端不得读写平台 token。

## Impact

- **代码**:packages/optimus-api 的 client-auth(realm 域模型、控制器、会话签发桥接)、user/admin-session(SSO 会话建立)、新增 feishu Driver;packages/mosaic-admin 登录页与 auth-providers 管理界面;SDK/文档同步。
- **API**:新增管理域 begin/callback 相关路由或在既有事务路由上按域区分;不动 C 端既有路由契约。
- **数据**:Realm/Binding 增加域维度(迁移);管理员身份链接新表(或复用 external identity 扩展,设计阶段定)。
- **边界风险**:与 auth-account-identifier-ownership 的 realm 发布/归属语义相邻,实施时不得改变 C 端既有归属行为;gateway-runtime-hardening 的真实管理员交互验收可搭车。
- **外部依赖**:飞书企业自建应用凭据(App ID/Secret、回调白名单)由用户侧提供,真实联调不阻塞仓库内验收。
