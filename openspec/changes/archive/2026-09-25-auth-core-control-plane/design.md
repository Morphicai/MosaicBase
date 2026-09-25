# Design

## Context

现有 ClientUser、外部账号表和 client JWT 位于 optimus-api，且 cookie refresh 与匿名 introspection 都没有 Realm、Connection、撤销或 Secret 边界。详见 `docs/AUTH_ARCHITECTURE.md`。

## Goals / Non-Goals

**Goals:** 建立所有 Provider 共用的控制面、身份目录、session 和内部自省基础。

**Non-Goals:** 本变更不实现任一外部 Provider、不拆物理 auth-service、不实现多 App 产品界面。

## Decisions

### Auth Connection 与 Driver 分离

Driver 是代码，Connection 是真实账号配置。Realm 绑定 Connection，Identity Domain 决定用户目录边界；这一层防止未来不同开发者/项目混用 issuer 与密钥。本期只提供系统管理员配置入口，并用不承载业务语义的 owner scope 为未来组织控制面预留边界。

### DB 与 Cache 的抽象边界

Auth DB 通过现有 `@optimus/database-config` + TypeORM repository 抽象提供权威持久化：配置、身份、session 审计和 migration 属于 DB；Auth 模块不直接拼接 MySQL/PostgreSQL 连接。

缓存复用现有 `@optimus/cache-contract` 的 `ICacheService`，但认证状态不能只依赖普通
`get/set/delete`：一次性 transaction 消费、`set-if-absent`、原子递增限流和撤销状态读取需要
新增 `IAtomicCacheService` 能力契约。Auth 依赖 `IAuthStateStore`/该能力接口，不 import
`ioredis`；Redis 只在 `@optimus/cache-redis` provider 内实现原子能力。Memory provider 可以
用于单元测试与本地无状态开发，但生产 Auth 必须配置支持原子能力且 fail-closed，不能沿用
通用 `CacheFactory` 的静默 memory fallback。

`@optimus/cache-remote` 不用于 auth-service 自己的 session/OTP 状态：那是 L2 消费 L1
缓存的跨进程能力，Auth 自己应持有本地 Cache contract 实例。Secret Store 仍只经
credentialRef 解析，避免用普通 entity 列保存 AppSecret。

### 内部自省受服务身份保护

L2 使用 service identity + grant 调内部 introspection；不再把用户 token 当成访问自省的授权。保留旧端点仅用于短期兼容。

### Connection 停用是会话安全动作

控制面停用 Connection 时，同步关闭其 Realm binding，并调用 session service 将该 Connection
的 active session 写为 revoked。session 验证还会直接检查 Connection 的 enabled 状态，作为
缓存或批量撤销临时故障时的 fail-closed 兜底。

## Risks / Trade-offs

- [缓存实现不支持原子语义或 Redis 不可用导致认证状态不一致] → `IAtomicCacheService` 能力探测、严格 CacheFactory、部署健康检查与 fail-closed；禁止 Auth 静默降级到普通 memory cache。
- [迁移破坏本地账号密码] → legacy Realm/Connection 与旧 token 自然过期双读。
- [Identity Domain 或 owner scope 过早产品化] → 只保留数据边界和预留字段，默认单产品，不做开发者组织、跨 App UI 或自助控制面。

## Migration Plan

1. 增量 migration 和 legacy local-password Realm。
2. 双读旧/new client session，所有新签发 session 带 sid。
3. 迁移 L2 到受保护 internal introspection，完成后移除匿名路径。
