# Design

## Context

AuthStateStoreService依赖IAtomicCacheService，业务无需感知Redis。当前生产装配及托管校验强制Redis，普通memory为会淘汰记录的LRU。默认SQLite仅承诺单Core实例，现有MySQL全库schema漂移独立于本次新增表。

## Goals / Non-Goals

默认无外部缓存服务，完整保留认证状态和原子语义；显式Redis可用。首轮不改SDK、不引入队列/分布式锁框架，不修复其他模块schema，不扩大PostgreSQL整应用或多实例支持范围。

## Decisions

1. CACHE_PROVIDER默认memory；AUTH_STATE_PROVIDER独立默认database，可显式redis，未知值失败。生产认证不允许memory和静默降级，Redis凭据仅在实际选择Redis时必需。
2. Core新增op_auth_state表及TypeORM版本迁移：SHA256命名空间/业务键为固定长度主键，JSON payload、每次写入的随机revision及毫秒expires_at。expiry索引支持清理；不建外键或持久化原始业务key。表类型对齐现有SQLite/MySQL迁移机制，保持PostgreSQL建表可移植但不宣称应用运行支持。
3. 使用数据库唯一键、条件UPDATE/DELETE及revision比较实现原子操作；不依赖进程锁或SQLite连接上的跨await事务。消费只有实际删除本版记录者返回值；计数CAS重试并保留初始窗口到期时间，避免丢计数/ABA。争用超过界限明确失败。TTL校验发生于读取与条件写入，过期清理每分钟分批500条，不淘汰未到期状态。
4. 保留原缓存接口；数据库认证实现所有操作故障抛出脱敏错误。Redis配置增加strictErrors，由认证装配启用，普通缓存保持原降级契约；限流自增与首次设置TTL在一个Lua操作内完成。
5. 默认Compose移除Redis及其依赖，提供独立Redis叠加文件。Zeabur三服务默认即可启动；可选Redis通过私网环境变量连接，生成Dockerfile由现有生成器更新。

## Risks / Trade-offs

数据库写入增加 → 限定默认单Core，真实并发/过期/重启测试；不承诺未测吞吐量。CAS饥饿或数据库不可用 → 有界失败，不把失败当未命中。敏感短期payload → 只在后端数据库/Redis保存，日志不含payload/key原文，按到期清理。

## Migration Plan

正常版本迁移新增独立表，不改既有业务数据。启动默认database；既有Redis部署若要保持在途状态需显式AUTH_STATE_PROVIDER=redis。不同状态后端不自动复制短期数据，切换前停止入口/等待在途事务到期，切换后重新开始登录。回滚按版本迁移删除仅本表，账号/会话/内容表不受影响。

## Sources

已核对SQLite事务与RETURNING官方说明；实现采用可移植条件写入，不要求特定引擎RETURNING支持。Redis原子脚本依据官方EVAL说明，真实Redis验收独立于SQLite用例。
