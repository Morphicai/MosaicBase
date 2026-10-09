# Proposal：T02 Docker 与首次安装（重做）

## Why

M1–M4 的 UI/功能已完整，但部署形态还没有验证过。当前基线里：

- `docker-compose.prod.yml` 是旧 v1 产物，只覆盖 `optimus-api / optimus-ui / optimus-next`，不包含新后台 `mosaic-admin`，且默认要 MySQL + minio（首版要求默认不用 MySQL、不用独立对象存储容器）
- `docker-compose.cms.yml`（8 服务、7 target）与 `docker/` 目录**不在当前基线**，不能原样取回
- 根 `Dockerfile` 只构建 `common/optimus-api/optimus-ui/optimus-next`，不包含 `mosaic-admin`、`brand`、`site-contract` 等 M1–M4 依赖
- 默认存储已定为**内置本地文件系统**（不是 minio），但 Compose 里仍引用 minio
- 没有 Setup → 登录 → 干净安装 → 重建保留数据的验证记录

本变更交付：一套可干净安装的 Compose + 每个服务的镜像、全新 SQLite 数据库、Redis、内置本地文件存储，以及安装→Setup→登录→重建保留数据的验证记录。

## What Changes

- **镜像**：重做根 Dockerfile，按服务分 target（core / portal / admin），包含 `mosaic-admin`、`brand`、`site-contract`；不构建被否决的 v1 `optimus-admin` 视觉层。
- **Compose**：新 `docker-compose.cms.yml`（默认 CMS 组合），服务为 `core`（optimus-api）、`portal`（optimus-next）、`admin`（mosaic-admin）、`redis`、`db`（SQLite 文件，命名卷）；**不引入 MySQL 容器、不引入 minio 容器**。
- **默认存储**：`STORAGE_PROVIDER=local`（内置本地文件系统，落命名卷），`minio`/`aliyun` 改为可选配置；`STORAGE_DATA_DIR` 由 Compose 挂载。
- **安装引导**：`MOSAIC_API_URL`、`MOSAIC_ADMIN_PUBLIC_URL`、`MOSAIC_PREVIEW_SECRET` 通过 `.env` 注入；`NEXT_PUBLIC_PORTAL_URL`（Portal 访问 admin 用）注入；Setup 后再次初始化返回 409。
- **健康检查**：每个服务 `/health`（Core 已有）与 `/api/setup/status`；C 端与后台的入口在 docs 明确。

## Capabilities

### New Capabilities

- `docker-install`: 全新 Compose、镜像、默认存储、Setup/重建验证、干净安装。

### Modified Capabilities

- 默认存储的 Compose 形态（minio 从必需降为可选）。

## Impact

根 Dockerfile、新增 `docker-compose.cms.yml`、`.env.example`（含新变量）、`docs/SELF_HOSTING.md`（干净安装步骤）；不改应用代码。验证只在新 clone / 新目录的 Docker 环境里进行，不用本机 node_modules / dev 数据库。
