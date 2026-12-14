# Design

## Context

当前 Mosaic Base 用 `docker-compose.cms.yml` 部署 5 个容器。每个服务是独立容器，通过 Docker 网络名互访（`http://core:8084`），compose 的 `depends_on: service_healthy` 保证启动顺序。生产模式强制 PostgreSQL 平台库 + 内容库（`deploy/runtime/core.mjs:11-16`）。

## Goals / Non-Goals

**Goals:**
- 单镜像包含全部 4 个应用进程 + 内置 PostgreSQL（仅供内容引擎）
- 平台库默认 SQLite，用户可切换 PostgreSQL/MySQL
- 一条 `docker run` 命令启动完整 CMS
- dev/prod 统一通过 Coolify 部署
- 保留多容器作为生产集群选项

**Non-Goals:**
- 不内置 Caddy（Portal 已是网关，HTTPS 交给 Traefik）
- 不支持单镜像水平扩展（多副本 + 共享外部 DB）
- 不改变多容器现有架构
- 不引入新的应用代码（仅修改数据库约束）

## Blog 与镜像复用

单镜像用 s6 启动监听 `127.0.0.1:8108` 的 `zone-content`。Core 通过部署默认配置登记服务身份和博客页面、静态资源入口。两个入口作为一组检查占用情况。已有服务配置优先，Setup 已负责初始化默认的 `blog` 分类。

现有 Compose 可以覆盖镜像入口，分别启动同一制品中的应用角色。该配置使用现有服务名、PostgreSQL、挂载及密钥交付方式，使现有部署可以升级应用制品而无需迁移平台库或媒体。

`Dockerfile.single` 为 Default Site 和 Blog 启用 Next.js standalone。打包沿用工作区锁文件和 Next 的追踪结果，同时保留 `public`、`.next/static` 以及服务器动态加载的 React、React DOM 和 Sharp。两个角色使用 `node server.js`，s6 模式仍监听 loopback，Compose 模式监听容器网络。独立角色镜像仍可使用 `next start`。同镜像 Compose 覆盖文件也兼容使用 `next start` 的旧发布镜像。

## Decisions

### 1. 使用 s6-overlay 管理进程

**选择**：s6-overlay（LinuxServer.io 等生产镜像的标准做法）

**理由**：
- PID 1：正确转发 SIGTERM、回收僵尸进程
- 进程守护：崩溃自动重启（带退避策略）
- 启动顺序：s6-rc 依赖关系（PostgreSQL → Core → Portal/Admin/Site）
- 日志聚合：各服务启动 banner 带 `[core]`/`[portal]` 等前缀；应用日志统一输出到容器 stdout（`docker logs` 查看），用服务名 grep 过滤。不为每个服务引入独立 s6-log pipeline（避免额外进程和信号复杂度）

**替代方案**：
- supervisord：Python 进程、信号处理差
- 自写脚本：需要自己处理信号/僵尸/重启

### 2. 数据库策略：内置 PG 仅供内容引擎

**选择**：内置 PostgreSQL 只创建 `mosaic_content` 库，平台库默认 SQLite

**理由**：
- 内容引擎（Payload）必须 PostgreSQL
- 平台库默认 SQLite 实现零配置评估
- 用户可通过环境变量切换平台库为 PostgreSQL/MySQL

**需要代码改造**：
1. `deploy/runtime/core.mjs`：去掉生产强制 PG 平台库的检查
2. `content-engine.service.ts:184-188`：去掉 `DATABASE_PROVIDER !== "postgresql"` 检查
3. `media-database.ts:37-41`：允许平台 SQLite/MySQL + 内容 PG 的媒体元数据存储

**跨库事务边界**：
- 媒体元数据存储到内容库（PG）
- 平台库与内容库无跨库事务（各自独立）
- 备份时成对导出（平台 dump + 内容 dump）

### 3. 启动时序：健康检查 + 有限等待

**选择**：HTTP 健康检查（`/api/setup/status`）+ 有限超时 + 失败传播

**理由**：
- Core 跑 200+ 迁移可能耗时数秒到数分钟
- TCP 端口开放 ≠ 应用就绪
- Core 崩溃时其他服务不能无限等待

**实现**：
```
PostgreSQL 初始化（initdb + 建库 + 密码文件）
  → Core 启动（loadBundledDatabases → runMigrations → listen）
  → 健康检查通过（/api/setup/status 返回 databaseStatus.connected === true）
  → Portal/Admin/Site 启动
```

**失败处理**：
- Core 进程退出时立即终止等待并输出失败原因
- 首次启动超时 10 分钟（非固定 30 秒）
- Core/PG 反复失败 3 次后整个容器退出

### 4. 密钥隔离：分 UID

**选择**：每个服务使用不同 UID，只有 Core 能读 PG 密码和主密钥

**理由**：
- 同 UID 的 0600 文件无法防止同用户进程读取
- 任意一个服务的 RCE 不应暴露其他服务的密钥

**实现**：
- PostgreSQL: UID 999
- Core: UID 1001
- Portal: UID 1002
- Admin: UID 1003
- Default Site: UID 1004
- 密钥文件：`/data/postgres-credentials/`（0600 1001:1001，只有 Core 能读）
- 派生身份：`/data/identities/mosaic-portal/secret`（0600 1002:1002）

**完整密钥集**：
- `JWT_SECRET`、`CLIENT_USER_JWT_SECRET`、`CRYPTO_SECRET`
- `SERVICE_TOKEN_SECRET`、`MOSAIC_INTERNAL_CALL_SECRET`
- `AUTH_SECRET_ENCRYPTION_KEY`、`AUTH_IDENTIFIER_LOOKUP_KEY`
- `MOSAIC_PREVIEW_SECRET`、`MOSAIC_CONTENT_SECRET`

### 5. 优雅停机：固定顺序 + 足够超时

**选择**：停机顺序 Portal/Admin/Site → Core → PostgreSQL，`docker stop` 超时 120 秒

**理由**：
- Core 只在迁移和应用初始化完成后才注册 Nest shutdown hooks（`main.ts:163-164`）
- 迁移期间收到 SIGTERM 时，Nest 优雅关闭逻辑还没注册
- TypeORM 的 `transaction: "each"` 能回滚单条迁移，但不能推断整个停机链路安全

**实现**：
- 所有 s6 run 脚本使用 `exec` 确保信号直接到达进程
- 迁移中收到 SIGTERM 时，等待当前迁移完成或安全中止
- 重启后必须能继续收敛（迁移记录一致）

### 6. 网络绑定：最小暴露

**选择**：只暴露 8086（Portal）和 8090（Admin），其他强制 127.0.0.1

**理由**：
- 未发布端口不等于其他容器不可访问
- Core 未设置 `APP_LISTEN_HOST` 时会监听默认地址
- Default Site 当前镜像明确使用 `0.0.0.0`（`Dockerfile:127`）

**实现**：
- Portal: `0.0.0.0:8086`
- Admin: `0.0.0.0:8090`
- Core: `127.0.0.1:8084`
- Default Site: `127.0.0.1:8184`
- PostgreSQL: `127.0.0.1:5432`

### 7. 持久化与备份：成对导出

**选择**：提供 `docker exec` 维护命令，先停止写入，再分别导出平台和内容库

**理由**：
- 不能直接 tar 正在运行的 PG 数据目录
- 升级可能执行不可逆迁移
- 丢失加密密钥时，仅有数据库 dump 无法恢复

**实现**：
```sh
docker exec mosaic sh -c '
  pg_dump -U mosaic_content mosaic_content > /data/backup/content.sql
  # 平台库 SQLite 时直接复制文件
  cp /data/sqlite/platform.sqlite /data/backup/
'
# 同时备份媒体文件和密钥
docker exec mosaic tar czf /data/backup/media.tar.gz /data/media
docker exec mosaic tar czf /data/backup/secrets.tar.gz /data/postgres-credentials /data/identities
```

### 8. 单镜像 → 多容器迁移：显式拓扑更新

**选择**：提供迁移工具/步骤，更新服务目录地址

**理由**：
- 单镜像首次启动把 Default Site 注册为 `127.0.0.1:8184`
- 迁移到多容器后，Core 容器里的 `127.0.0.1` 不再指向 Default Site
- 当前部署默认值不会覆盖已有管理选择（`docs/SELF_HOSTING.md` → “Runtime addresses and configuration”一节）

**实现**：
1. 备份单镜像数据（PG dump + SQLite 文件 + 媒体 + 密钥）
2. 在多容器环境恢复数据
3. 更新服务目录：`UPDATE service_catalog SET base_url = 'http://default-site:8184' WHERE key = 'default-site'`
4. 验证 MF/预览入口

## Risks

| 风险 | 影响 | 缓解 |
|---|---|---|
| 跨库事务边界复杂 | 数据不一致 | 明确媒体元数据存储位置，充分测试 |
| 单容器资源占用高 | OOM | 4 GiB 验收起点，限制 PG 连接数和 Node heap |
| 迁移中停机数据不一致 | 数据库损坏 | 停机顺序 + 120s 超时 + 必测迁移中停机 |
| 单镜像→多容器迁移遗漏 | 服务目录地址错误 | 提供显式迁移工具/步骤 |
