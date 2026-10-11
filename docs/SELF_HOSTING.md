# Mosaic Base 自部署指南

> 本指南适用于 v0.1.0-alpha 的单实例自部署。生产配置的所有 secret 必须生成独立值、不能沿用示例。

## 一、依赖与最低要求

| 项 | 最低要求 |
|---|---|
| CPU | 2 核 x86_64（已实测 Apple Silicon 构建 arm64 镜像；镜像在 alpine 基础上跨架构可运行，生产环境实测的 x86_64/arm64 组合选实测为准） |
| 内存 | 2 GB |
| 磁盘 | 4 GB（镜像约 1.2 GB × 3 + 卷数据） |
| 环境 | Docker 24+、Docker Compose v2 |
| 网络 | 无外部云依赖；minio / 对象存储 / 邮件 / SMS 是可选 |

默认组合（本指南实测）：

- **数据库**：SQLite 文件（命名卷 `sqlite-data`）
- **存储**：内置本地文件系统（命名卷 `media-data`），MySQL / minio / aliyun 为可选
- **缓存**：Redis（命名卷 `redis-data`）
- **服务**：Core(8084)、Portal(8086)、Admin(mosaic-admin, 8090)，宿主机只暴露 8086 / 8090

## 二、干净安装

```bash
# 克隆仓库
git clone <your-repo-url> mosaic-base && cd mosaic-base

# 创建并修改环境变量（先别用 cp .env.example .env 就启动，有些值必须改）
cp .env.example .env
# 修改 .env 里的以下值（把 change-me-* 改掉，生产生成随机值）：
#   REDIS_PASSWORD、JWT_SECRET、CRYPTO_SECRET、MOSAIC_PREVIEW_SECRET
#   MOSAIC_ADMIN_PUBLIC_URL（后台对外地址，如 https://admin.example.com）
#   NEXT_PUBLIC_PORTAL_URL（Portal 对外地址，如 https://blog.example.com）

# 构建镜像并启动
docker compose -f docker-compose.cms.yml up -d --build
```

首次启动后 Core 会自动跑 TypeORM migrations（无人工命令）。Portal/Admin 会等 Core `/api/setup/status` 返回 `databaseStatus.connected: true` 前，其后不关闭。

## 三、首次 Setup

1. 浏览器打开 **Admin** `http://localhost:8090/setup`（或配置的真实 admin 域名）
2. 建议先 setup 站点(`${SITE_NAME}`)与创建首个管理员：
   - 输入站点名称、管理员账号、密码、验证码
   - 成功后跳到登录页
3. 登录后进入工作台

新安装的系统标签使用英文：默认角色为 Administrator / Content editor / Member，管理员未填写姓名时使用 System administrator。站点默认语言为 en-US，同时启用 zh-CN；Setup 输入的站点名称写入英文文案，中文文案仍独立维护。欢迎文章包含真正的中英文版本，按各自语言访问。后台界面可独立切换中英文。

已有实例升级会通过 TypeORM migration 更新尚未自定义的旧系统标签，不重新执行 Setup，也不覆盖已保存的站点语言、内容、词条、授权或凭据。

**重复初始化被拒绝**：再次打开 `/setup` 会看到"系统已初始化，不能再次执行安装"。

## 四、内容最小闭环

1. 在 Admin → 分类：新建"产品更新"分类
2. 在 Admin → 文章 → 新建：标题/正文/分类/英语 ✅（保存草稿）
3. 发布英文文章 → Portal `http://localhost:8086/en-US/blog/{slug}` 能看到文章；中文译文发布后使用 `/zh-CN/blog/{slug}` 访问
4. 再保存新的草稿 v2，点「授权预览」：后台会签发 token，在 Portal 新窗口打开预览（匿名看不到该草稿版，token 过期 1 小时）

## 五、持久化与重建

- **数据库**：卷 `mosaic-cms_sqlite-data` → `/data/sqlite/optimus.db`
- **媒体文件**：卷 `mosaic-cms_media-data` → `/data/media/`
- **日志**：卷 `mosaic-cms_core-logs`（Nest/Core 日志）
- **重建后数据仍在**：`docker compose down` 后 `up -d`，登录、文章、分类、媒体文件全部保留。不需要额外迁移。

**备份**：当前只支持按数据卷备份（`docker run --rm -v mosaic-cms_sqlite-data:/data alpine tar czf - /data > backup.tar.gz`）。跨实例恢复由 T09 覆盖。

## 六、默认环境的变量表

| 变量 | 用途 | 默认值 |
|---|---|---|
| `REDIS_PASSWORD` | Redis 密码 | 必填（开发可改随机值） |
| `JWT_SECRET` | 管理员 JWT 签名 | 必填 |
| `CRYPTO_SECRET` | 加密（凭据/凭据签名） | 必填 |
| `MOSAIC_PREVIEW_SECRET` | 授权预览 token 签名（Core 与 Admin 共用） | 必填 |
| `MOSAIC_ADMIN_PUBLIC_URL` | 后台对外规范地址 | `http://localhost:8090` |
| `NEXT_PUBLIC_PORTAL_URL` | Portal 对外规范地址（编辑器授权预览用） | `http://localhost:8086` |
| `SITE_PUBLIC_URL` | Portal 对外规范地址（SEO/元信息） | `http://localhost:8086` |
| `STORAGE_PROVIDER` | `local`（默认，内置本地文件系统）/ `minio` / `aliyun` | `local` |
| `STORAGE_DATA_DIR` | local provider 的数据目录 | `/data/media` |
| `SQLITE_DATABASE_PATH` | SQLite 文件路径 | `/data/sqlite/optimus.db` |

## 七、可选启用（不在默认组合）

- **minio**：把 `STORAGE_PROVIDER` 改为 `minio`，把 `.env.example` 对应的 minio 配置项取消注释并设置
- **MySQL**：当前不支持开箱即用的 MySQL 组合（MySQL 的迁移与 SQLite 共用 TypeORM迁移，`DB_SYNCHRONIZE=false` 就行）。如需，把 `DATABASE_PROVIDER` 与 MySQL 配置写入 `.env` 并触发 `pnpm --filter nest-service migration:run`
- **agent/partner/order 等 L2 子应用**：不在首版基础组合，按各自服务的说明组装（走现有服务目录 embed）

## 八、当前验收覆盖（所见）

- 干净 clone → build → up → 登录 → 新建分类/文章 → 发布 → Portal 可见 → down/up 重建 → 数据仍保留 → Portal 仍可见
- 重复初始化：409
- 默认组合（SQLite + 本地存储 + Redis）

非默认组合（MySQL、其他对象存储、更多架构）没有验收记录；不做"全部作用已支持"的声称。
