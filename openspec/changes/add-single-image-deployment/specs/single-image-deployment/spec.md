# 单镜像部署

## Purpose

让开发者一条 `docker run` 命令（或 Coolify 一键部署）启动完整可用的 Mosaic Base CMS，同时保留多容器作为生产集群选项。单镜像包含 Core、Portal、Admin、Default Site、Blog 和内置 PostgreSQL（仅供内容引擎），平台库默认 SQLite（零配置评估），用户可切换 PostgreSQL/MySQL。

## ADDED Requirements

### Requirement: 单镜像包含全部应用进程
单镜像 SHALL 包含 Core、Portal、Admin、Default Site、Blog 和内置 PostgreSQL 共 6 个进程。Portal SHALL 作为公网入口（8086），Admin SHALL 作为管理后台（8090），Core、Default Site、Blog、PostgreSQL SHALL 强制绑定 127.0.0.1。

#### Scenario: 一条命令启动完整 CMS
- **WHEN** 开发者运行 `docker run -d -p 8086:8086 -p 8090:8090 -v mosaic-data:/data ghcr.io/morphicai/mosaic:latest`
- **THEN** 30-120 秒内访问 `http://localhost:8086` 看到默认站点，访问 `http://localhost:8090` 进入 Setup 向导

#### Scenario: 只暴露必要端口
- **WHEN** 单镜像运行中
- **THEN** 只有 Portal（8086）和 Admin（8090）绑定 0.0.0.0，Core（8084）、Default Site（8184）、Blog（8108）、PostgreSQL（5432）绑定 127.0.0.1

### Requirement: 单镜像内置博客入口

单镜像 SHALL 同时包含 Blog 服务、页面和静态资源路由，默认读取 Setup 初始化的 `blog` 分类。部署默认配置 SHALL 保留已有的服务配置和占用相同路径或 scope 的自定义入口。Blog SHALL 以独立 UID 启动，只读取本服务身份和业务所需密钥。

#### Scenario: 安装后访问博客
- **WHEN** 单镜像在空数据卷启动且管理员完成 Setup
- **THEN** Portal 可访问 `/blog` 和博客页面引用的 `/content-static/*` 资源，管理员在 `blog` 分类发布的公开文章可由 `/blog` 访问

#### Scenario: 升级已有目录
- **WHEN** 现有服务已经占用博客或静态资源入口，或管理员编辑过同 key 的配置
- **THEN** Core 保持现有配置并继续启动

#### Scenario: 补齐早期单镜像的博客内容初始化
- **WHEN** SQLite 平台库已有安装记录，且同一部署的内容库还没有站点设置
- **THEN** 启动补齐站点、默认分类与文案，保留原后台会话和已保存的站点名称与描述

#### Scenario: 现有 Compose 消费同一镜像
- **WHEN** 部署者选择由一个镜像提供各应用的现有 Compose 工作负载
- **THEN** 各应用使用同一镜像和各自的入口，保留 PostgreSQL、卷及路由地址

#### Scenario: 单镜像运行 standalone 的首页和博客
- **WHEN** 使用单镜像构建运行 Default Site 和 Blog
- **THEN** 两个应用使用 Next.js standalone 入口，首页、博客、公开静态资源、图片优化及动态运行依赖均可用

### Requirement: 使用 s6-overlay 管理进程生命周期

单镜像 SHALL 使用 s6-overlay 作为 PID 1，管理 6 个进程的启动、运行、重启和停机。启动顺序 SHALL 为 PostgreSQL → Core → Portal/Admin/Site/Blog，停机顺序 SHALL 为 Portal/Admin/Site/Blog → Core → PostgreSQL（最后）。

#### Scenario: 进程崩溃自动重启
- **WHEN** 任意应用进程崩溃
- **THEN** s6-overlay 自动重启该进程，带退避策略（1s/5s/15s），连续失败 3 次后整个容器退出

#### Scenario: 优雅停机
- **WHEN** 执行 `docker stop --stop-timeout 120`
- **THEN** 先停 Portal/Admin/Site/Blog，再停 Core（完成当前迁移或安全中止），最后停 PostgreSQL

### Requirement: 内置 PostgreSQL 仅供内容引擎
内置 PostgreSQL SHALL 只创建 `mosaic_content` 库供 Payload 使用。平台库（TypeORM）SHALL 默认 SQLite（`/data/sqlite/platform.sqlite`），用户可通过 `DATABASE_PROVIDER` 环境变量切换为 PostgreSQL 或 MySQL。

#### Scenario: 默认零配置评估
- **WHEN** 开发者不设置任何数据库环境变量
- **THEN** 平台库使用 SQLite 文件，内容库使用内置 PostgreSQL，无需外部数据库

#### Scenario: 切换外部 PostgreSQL 平台库
- **WHEN** 用户设置 `DATABASE_PROVIDER=postgresql`、`POSTGRES_HOST=my-pg.example.com` 等
- **THEN** 平台库连接外部 PostgreSQL，内容库仍使用内置 PostgreSQL（除非用户显式将 `MOSAIC_CONTENT_POSTGRES_URL` 指向外部）

#### Scenario: 切换外部 MySQL 平台库
- **WHEN** 用户设置 `DATABASE_PROVIDER=mysql`、`MYSQL_HOST=my-mysql.example.com` 等
- **THEN** 平台库连接外部 MySQL，内容库必须 PostgreSQL（内置或外部）

### Requirement: 启动时自动生成密钥并隔离
首次启动 SHALL 自动生成完整密钥集（PG 密码、`SERVICE_TOKEN_SECRET`、`JWT_SECRET`、`AUTH_SECRET_ENCRYPTION_KEY` 等），写入 `/data/` 卷（0600 权限）。每个服务 SHALL 使用不同 UID，只有 Core 能读取 PG 密码和主密钥。

#### Scenario: 首次启动生成密钥
- **WHEN** 空卷首次启动
- **THEN** 生成随机密钥，使用 `umask 077` + 临时文件 + 原子 rename 写入，权限 0600

#### Scenario: 密钥隔离
- **WHEN** 服务运行中
- **THEN** PostgreSQL（UID 999）、Core（UID 1001）、Portal（UID 1002）、Admin（UID 1003）、Default Site（UID 1004）各自降权，只有 Core 能读 `/data/postgres-credentials/`

#### Scenario: 密钥缺失拒绝启动
- **WHEN** 已有数据库但密钥文件缺失或为空
- **THEN** 拒绝启动并输出明确错误，不重新生成密钥

### Requirement: 启动等待协议
Core SHALL 在跑完 TypeORM + Payload 迁移后才 listen(8084)。Portal/Admin/Site SHALL 等待 Core 健康检查通过（`/api/setup/status` 返回 `databaseStatus.connected === true` 且 `apiStatus.status === "ok"`），Core 进程退出时立即终止等待。

#### Scenario: Core 迁移期间其他服务等待
- **WHEN** Core 正在跑迁移（首次启动可能数分钟）
- **THEN** Portal/Admin/Site 等待 Core 健康检查通过，超时 10 分钟，Core 退出时立即失败

#### Scenario: PostgreSQL 健康检查
- **WHEN** PostgreSQL 启动后
- **THEN** 不仅检查 `pg_isready`，还确认 `mosaic_content` 库及应用账号可连接

### Requirement: 持久化与备份
单镜像 SHALL 使用 `/data` 卷持久化所有数据。备份 SHALL 先停止写入，再分别导出平台和内容库，同时保存媒体文件和原始密钥。

#### Scenario: 持久化卷结构
- **WHEN** 挂载 `/data` 卷
- **THEN** 包含 `postgres/`、`postgres-credentials/`、`media/`、`logs/`、`identities/`、`sqlite/` 子目录

#### Scenario: 成对备份
- **WHEN** 执行备份命令
- **THEN** 先停止写入，分别导出平台库（SQLite 文件或 PG dump）和内容库（PG dump），同时备份媒体文件和密钥

#### Scenario: 不能直接 tar PG 数据目录
- **WHEN** PostgreSQL 运行中
- **THEN** 不允许直接 tar `/data/postgres/`，必须使用 `pg_dump`

### Requirement: 单镜像到多容器迁移
从单镜像迁移到多容器时，SHALL 提供显式的拓扑迁移步骤，更新服务目录地址（127.0.0.1 → 服务名），并验证 MF/预览入口。

#### Scenario: 迁移到多容器
- **WHEN** 用户从单镜像迁移到 `docker-compose.cms.yml`
- **THEN** 备份单镜像数据 → 在多容器环境恢复 → 更新服务目录地址 → 验证 MF/预览入口

### Requirement: 通过 Coolify 部署
dev 和 prod 环境 SHALL 统一通过 Coolify 部署单镜像，Traefik 自动处理 HTTPS 和域名路由。

#### Scenario: Coolify 一键部署
- **WHEN** 在 Coolify 中创建 Docker Image 应用，配置镜像 `ghcr.io/morphicai/mosaic:latest`、端口 8086/8090、卷 `/data`、域名
- **THEN** Traefik 自动路由 `cms.example.com → Portal:8086`、`admin.example.com → Admin:8090`，自动签发 HTTPS 证书

### Requirement: 内容引擎支持混合数据库
内容引擎（Payload）使用 PostgreSQL 时，SHALL 允许平台库为 SQLite、MySQL 或 PostgreSQL，不再强制平台库必须 PostgreSQL。

#### Scenario: 平台 SQLite + 内容 PG
- **WHEN** `DATABASE_PROVIDER=sqlite` 且 `MOSAIC_CONTENT_POSTGRES_URL` 已配置
- **THEN** 内容引擎正常启动，不再抛出 "PostgreSQL content requires the PostgreSQL platform provider"

#### Scenario: 平台 MySQL + 内容 PG
- **WHEN** `DATABASE_PROVIDER=mysql` 且 `MOSAIC_CONTENT_POSTGRES_URL` 已配置
- **THEN** 内容引擎正常启动

### Requirement: 媒体元数据支持混合数据库
平台库为 SQLite/MySQL 时，媒体元数据 SHALL 存储到内容库（PostgreSQL），不再强制平台连接必须 PostgreSQL。

#### Scenario: 平台 SQLite 的媒体元数据
- **WHEN** `DATABASE_PROVIDER=sqlite` 且上传媒体
- **THEN** 媒体元数据存储到内容库（PG），不再抛出 "Media content storage requires PostgreSQL"
