# Proposal

## Why

客户端用户目前使用自增主键，并直接显示给用户，容易被枚举且暴露账号数量。项目尚未上线，按当前模型清理客户端测试数据后统一改成随机 UUID，无需旧 ID 映射或兼容分支。

## What Changes

- **BREAKING**：ClientUser.userId 使用 UUID v4，身份、登录标识、审计、会话及 SDK 同步使用字符串 UUID。
- SQLite/MySQL 共用 TypeORM 结构迁移；迁移要求受影响账号表为空，测试数据通过显式开发清理脚本重建。
- 保留管理员、Realm/Domain、认证来源、凭据配置与登录方式发布配置。
- 明确资料中的 emailSource 是来源字段，`(Provider)` 仅为前端展示。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `auth-provider-runtime`：平台用户标识使用随机 UUID，保持跨认证来源的稳定归属。

## Impact

ClientUser 主键与 Auth 用户引用、auth-sdk 类型、TypeORM 迁移、开发数据重建脚本及认证集成测试。现有客户端会话失效，需要重新登录或注册；供应商账号不删除。
