# Proposal

## Why

需要一个独立、自定义供应商服务验证平台模型所有权和扩展边界。Better Auth 可作为标准 OIDC IdP，先证明互操作性，避免把试点扩大为自定义 scoped 数据库和私有 callback 桥重写。

## What Changes

- 新增独立 ESM Better Auth OIDC 服务，固定 core/OAuth Provider/JWT 插件版本，自己的登录页/账号/内部 Session。
- 官方数据库运行适配能力配合项目统一 TypeORM 迁移维护私有 op_ba_* core/插件表；不新增第二条 migrate/synchronize。
- 平台走 OIDC RP，复用基础变更的事务、验证和 RCAM，签发平台 Session；业务不接收库 token/cookie。
- 首次试点可以托管供应商登录入口和本地邮箱凭据完成闭环；独立 Google 方法、原始锚点和真实授权另验。
- Domain 仍是平台映射范围；供应商凭据隔离按独立实例实现，不提前构建跨 Domain scoped Adapter。

## Capabilities

### New Capabilities

- `better-auth-provider-service`: 独立 OIDC 服务、私有存储、平台账号/会话边界与试点验收。

### Modified Capabilities

无；使用 auth-federation-foundation 已定义的扩展行为。本变更不再次覆盖相同 requirement。

## Impact

新增 auth-provider-better-auth-service、端口登记、私有统一迁移、依赖/lockfile及 CLI 配置记录；不会成为 auth-sdk/UI 或主 API 的库依赖。依赖联邦基础的实现；方法管理功能可随后接入，不作为试点本地 OIDC 闭环的阻塞项。
