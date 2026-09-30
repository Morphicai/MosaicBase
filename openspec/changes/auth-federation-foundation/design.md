# Design

## Context

基准 e6e7991。已有手写 JWT/JWKS、OIDC Driver 和 Remote /assert，新增 service-protocol 仅原型；HS256 用户 proof 已撤回。方案依据 docs/AUTH_BROKER_FINAL_DESIGN.md。

## Goals / Non-Goals

Goals：成熟 OIDC/JOSE 验证和按来源锚点准入，本地端到端 fixture 可验证。Non-Goals：不实现 Microsoft/SMS、Better Auth 或整个方法控制台，不把管理检查放入认证请求。

## Decisions

- 优先 openid-client 6.8.8 和 jose 6.2.12（官方/npm 当前精确版）；主 API 使用 Node >=22.12 的原生 ESM require，避免全仓模块重构。旧 TypeScript 不导入上游类型，受限内部包装隔离库边界；测试以真实网络 fixture 为准。Linux 生成 lockfile，宿主 frozen 安装。
- SDK 平台 begin/complete 保留；OIDC 是对外协议。固定 metadata/discovery、callback、state/nonce/PKCE，使用库验证响应；ID token 与 access token 用不同规则。auth_time 表示认证时间，iat 不作再认证时间。
- Remote 仅保留凭据验证用途，返回独立非对称 JWS（身份和上下文直接在签名内）；复用服务目录/grant，不在 server-sdk 派生供应商用户签名密钥。用已登记 JWKS，签名 type/issuer/audience 与服务 token 分开。
- 供应商账号锚点固定 Integration/Domain/运行应用范围。仅服务器构造；收到原始 Google 和 contact 证明还需审核准入，不由 manifest 自授信。准确映射优先，邮箱变化不迁移 userId。
- TypeORM 既有 CanonicalIdentity 保存锚点；如需新增稳定命名空间关系，使用可移植迁移。provider-account 不直接扩大 Google 白名单。

## Risks / Trade-offs

[Node/模块] → 固定 Node 最低版、Docker/开发脚本检查；Jest 的 ESM 行为用原生装载或独立 fixture 验证，不绕过真实密码/签名。
[重放/轮换] → 原子事务消费、受限 JWKS 缓存、错误 kid/当前授权重核测试。
[邮箱自动关联] → 默认来源名单空，来源白名单与 Domain 策略分别审核，冲突不迁移。

## Migration Plan

先替换未集成 Contract 原型和 Remote 调用方，删除 /assert 旧形状；不保留接口别名。更新标准 OIDC Driver、来源准入和数据库 fixture，关闭不可用新路径回退部署，不删除用户/身份。真实 OAuth 验收独立记录。
