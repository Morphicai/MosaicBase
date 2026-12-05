# Proposal

## Why

当前 Mosaic Base 用 5 个 Docker 容器部署（Core、Portal、Admin、Default Site、PostgreSQL），对首次接触的开发者造成心智负担：需要理解 Docker Compose、服务名、网络、卷的概念，想快速评估 CMS 能力时启动成本高。

## What Changes

- 新增**单镜像部署模式**：一条 `docker run` 命令（或 Coolify 一键部署）启动完整可用的 CMS，包含全部 4 个应用进程 + 内置 PostgreSQL（仅供内容引擎）。
- 平台数据库（TypeORM）**默认 SQLite**（零配置评估），用户可通过环境变量切换为 PostgreSQL / MySQL。内容引擎（Payload）必须 PostgreSQL，默认使用内置实例。
- 使用 **s6-overlay** 作为 PID 1 管理进程生命周期：正确转发 SIGTERM、进程崩溃自动重启、启动顺序控制、日志聚合。
- 只暴露 **8086**（Portal，公网入口）和 **8090**（Admin，管理后台），其他进程强制绑定 127.0.0.1。
- 启动时自动生成密钥（PG 密码、SERVICE_TOKEN_SECRET、JWT_SECRET 等），写入 `/data/` 卷（0600 权限），各服务使用不同 UID 隔离。
- **需要代码改造**：去掉"内容引擎强制平台库 PG"的约束，允许平台 SQLite/MySQL + 内容 PG。
- **保留多容器模式**作为生产集群选项，单镜像与多容器共享同一份代码和镜像构建流程。
- dev/prod 环境统一通过 **Coolify** 部署单镜像，Traefik 自动处理 HTTPS 和域名路由。

## Capabilities

### New Capabilities

- `single-image-deployment`: 单镜像构建、s6-overlay 进程管理、启动时序、密钥生成与隔离、优雅停机、持久化与备份。

### Modified Capabilities

- `content-engine`: 去掉平台库必须 PostgreSQL 的约束，允许平台 SQLite/MySQL + 内容 PG。
- `media-storage`: 允许平台 SQLite/MySQL 时媒体元数据存储到内容库（PG）。

## Impact

- **新增**：`Dockerfile.single`、`deploy/runtime/s6-rc.d/`、启动脚本、密钥生成脚本
- **修改**：`deploy/runtime/core.mjs`（生产检查）、`content-engine.service.ts`（平台库约束）、`media-database.ts`（媒体元数据约束）
- **CI/CD**：GitHub Actions 构建单镜像并推送 GHCR（`ghcr.io/morphicai/mosaic:latest`）
- **文档**：README、SELF_HOSTING、DEVELOPER_KIT、Coolify 部署指南、单镜像→多容器迁移指南
