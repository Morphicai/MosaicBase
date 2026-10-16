# Proposal

## Why

默认单实例CMS目前因认证状态装配与部署校验强制依赖Redis，增加安装和托管成本。用户要求Redis可选、默认无Redis，同时保留完整登录、一次性票据、限流及重启后的认证状态。

## What Changes

- **BREAKING**：默认普通缓存使用memory，认证状态使用现有数据库；独立配置AUTH_STATE_PROVIDER=database或redis，不再从CACHE_PROVIDER隐式决定认证状态。
- 实现持久化数据库原子状态、TTL、限流及过期清理，数据库故障明确失败。
- 保留显式Redis后端及相同认证契约，禁止认证故障时静默降级。
- 默认Compose/Zeabur只需Core、Portal、Admin；Redis通过可选编排或外部连接启用，更新环境模板、就绪判断及文档。
- 不修改公开SDK调用；原有MySQL结构漂移、权限快照和认证夹具问题保持独立记录。

## Capabilities

### New Capabilities

- `authentication-state-storage`：可选数据库/Redis认证状态、原子消费、限流、TTL与故障语义。

### Modified Capabilities

- `cms-self-hosted-runtime`：默认无Redis的三应用安装及显式可选Redis配置。

## Impact

Core缓存装配和认证就绪状态、新状态实体及版本迁移、Redis适配器、Docker/Zeabur文件、配置模板和接入文档。默认SQLite限定单Core实例；数据库状态接入不扩大PostgreSQL整应用或多实例支持承诺。不读取或清理原体验站数据，不迁移Redis中的短期在途状态。
