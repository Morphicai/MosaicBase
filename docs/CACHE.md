# 缓存与认证状态

默认单实例不需要Redis：Core、Portal、Admin三个应用服务即可。普通缓存使用进程内memory，认证短期状态保存在现有数据库中，随SQLite数据卷持久化。配置与认证就绪状态分别报告两者，SDK和业务接口不随存储选择变化。

| 变量 | 默认值 | 可选值与职责 |
| --- | --- | --- |
| CACHE_PROVIDER | memory | memory或redis，保存可重新计算的普通缓存 |
| AUTH_STATE_PROVIDER | database | database或redis，保存认证事务、管理员登录失败/计算挑战、一次性票据、防重放记录和限流计数 |

认证状态不使用普通LRU缓存；数据库及Redis模式都需要原子创建、一次性消费和准确计数。数据库模式按请求检查到期时间，每分钟分批清理已到期记录，不因容量淘汰有效状态。选定后端故障时认证请求明确失败，不静默切换到memory或其他后端。

会话和撤销状态本来就保存在数据库；认证状态存储另外维护短期撤销记录。重建时保留数据库卷和原签名/加密密钥，未到期认证状态与限流计数继续有效。数据库状态表由正常TypeORM版本迁移管理，不手工开synchronize。

## 默认Docker与Zeabur

按[自部署](SELF_HOSTING.md)或[Zeabur](ZEABUR.md)指南运行三个应用即可。不需要创建Redis服务、填写Redis密码或开放Redis端口。默认SQLite只运行一个Core实例；更多吞吐量和多实例需要独立验收，不能仅凭选择了Redis就宣称完成水平扩容。

## 显式启用Redis

需要Redis时，保留基础配置并合并[Redis模板](../deploy/cache/redis.env.example)。Core消费REDIS_HOST、REDIS_PORT、REDIS_PASSWORD，REDIS_DB可选且允许0。Portal/Admin不需要Redis凭据。

直接Docker安装可追加[Redis编排](../docker-compose.redis.yml)：

```sh
docker compose -f docker-compose.cms.yml -f docker-compose.redis.yml up -d --build
```

该编排显式将普通缓存和认证状态都选为redis，增加一个使用独立卷的私网Redis服务。REDIS_PASSWORD必须由受保护配置提供；不设置公共默认口令。可与[对象存储编排](../docker-compose.storage.yml)一起叠加。

仓库镜像验收工具`node scripts/build-cms-images.mjs`默认只构建三个应用；需要同时构建可选缓存镜像时增加`--with-redis`。安装验收工具读取同一份构建状态，按所选组合运行。

本地开发基础设施中的Redis也默认不启动；需要调试时使用`docker compose -f docker-compose.dev.yml --profile redis up -d redis`。该服务仅绑定本机loopback，不作为生产部署入口。

在Zeabur增加同项目Redis服务，将面板显示的私网连接信息填写到Core，并按需选择：

| 需求 | CACHE_PROVIDER | AUTH_STATE_PROVIDER |
| --- | --- | --- |
| 默认无Redis | memory | database |
| 只共享认证状态 | memory | redis |
| 只缓存普通读取结果 | redis | database |
| 两者使用Redis | redis | redis |

仅选择Redis的组合需要Redis连接变量；未知provider或认证状态选择memory会被拒绝。普通缓存的连接失败可按缓存未命中处理，认证状态的操作失败则必须拒绝请求。

## 切换与支持边界

不同认证状态后端不自动搬运短期事务。切换前暂停新认证入口，处理已有票据、防重放记录及限流窗口后再切换，必要时重新开始登录。不要在认证请求进行中反复修改provider。用户、已保存会话、文章和媒体仍保留在原数据库及存储后端。

默认支持边界为持久化SQLite和单Core；数据库状态适配不扩大PostgreSQL整应用支持承诺，也不修复其他模块既有MySQL结构漂移。完整备份恢复、外部云Redis和跨架构部署按独立验收记录，见[整体状态](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)。
