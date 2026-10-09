# Design：T02 Docker 与首次安装

## Context

M1–M4 功能已完整（分类/编辑器/媒体/发布）。当前基线 Dockerfile 是 v1 残留（单 target、3 包），Compose 里 minio + MySQL 是 v1 的默认假设，与首版"SQLite + 内置本地文件系统"的决定（D-04 修订）冲突。`mosaic-admin` 是独立 Next 应用（8090），当前生产构建产物存在但未被镜像覆盖。Portal（8086）与 Admin（8090）都依赖 Core（8084）。

## Goals / Non-Goals

- Goals: 全新 Docker 环境里 `docker compose -f docker-compose.cms.yml up -d --build` → 打开 Portal/Admin → Setup → 登录 → 写内容 → 重建容器 → 数据仍在（SQLite 文件 + 本地文件存储落命名卷）。
- Non-Goals: MySQL/PostgreSQL/多实例高可用（首版单实例）；minio/对象存储默认启用（可选）；vendor 应用（agent/partner/order）不纳入基础组合。

## Decisions

1. **镜像分 target**：根 Dockerfile 3 个 target（core、portal、admin），都从 monorepo 根构建。builder 阶段只装生产依赖（`pnpm install --frozen-lockfile`，workspace 链接保留），生产阶段不装 devDependencies。`mosaic-admin` 与 Portal 都需要 `brand`、`site-contract`、`permission` workspace 包，所以 builder 的 COPY 范围要包含这些 package.json 与 `packages/brand`、`packages/site-contract`、`packages/permission`、`packages/mosaic-admin` 的源码。
2. **Compose 服务**：`db`（SQLite 文件，命名卷 `sqlite-data`）、`redis`（轻量，可选仅作 future 预留）、`core`（Nest，8084，含 TypeORM migrations 在 entrypoint 跑）、`portal`（Next SSR，8086）、`admin`（Next SSR，8090）。网络：内部 bridge；宿主机只暴露 8086（Portal）与 8090（Admin）；8084 不直接暴露（或可选，先默认不暴露，Portal/Admin 通过容器网络访问）。
3. **默认存储**：`STORAGE_PROVIDER=local`、`STORAGE_DATA_DIR=/data/media`，命名卷 `media-data`。`minio` 与 `aliyun` 作为可选环境变量（默认不启用）。M4 的预览 token secret `MOSAIC_PREVIEW_SECRET` 由 `.env` 提供，构建期不写死。
4. **首次启动流程**：Core 容器 entrypoint 先跑 `pnpm --filter nest-service migration:run`，再启动 API。Admin/Portal 起前等 Core `/api/setup/status` 的 `databaseStatus.connected=true`。Setup 完成后再初始化返回 409（现有后端已拒绝）。
5. **干净安装验收**：在临时目录（不是本仓库的 clone）`git clone` 一份，`docker compose up -d --build`，验证 Setup/登录/重建。不重用本机 node_modules / dev 数据库。

## Risks / Trade-offs

- **lockfile 必须在 Linux 容器里处理**（CLAUDE.md 警告：macOS 直接 `pnpm install` 会丢 libc 平台字段）。builder 阶段在 alpine 里跑 `pnpm install`，与本地隔离。
- **`packages/common` 必须先构建**（workspace 链接指向构建产物），builder 阶段里先 `pnpm --filter @optimus/common build`，再 build 其他包。
- **`mosaic-admin` 的 `MOSAIC_API_URL`**：生产构建时写死指向 `core:8084`（容器网络名），不能是 localhost；通过构建参数 `NEXT_PUBLIC_API_URL` / 运行时环境变量区分。
- **Preview token secret 必须一致**：Core 与 Admin 共用 `MOSAIC_PREVIEW_SECRET`，否则授权预览 401。
- **健康检查**：Core 的 `/health` 已有；Admin/Portal 用 `/api/setup/status`（Core）+ 自身可达性。Compose 加 `depends_on` + `healthcheck`，起后等 Core ready 再让 Portal/Admin 服务可访问。
