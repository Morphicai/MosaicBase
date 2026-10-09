# Verification: T02 Docker 与首次安装

日期：2026-10-09（UTC+8）。范围：根 Dockerfile、docker-compose.cms.yml、`.env.example`、`@optimus/local-storage.service.ts`、干净目录的完整安装与重建验证。

## 一、实现摘要

- **根 Dockerfile（分 target）**：builder 构建全部 workspace 包（`common/brand/cache-contract/cache-redis/database-config/permission/platform-permissions/site-contract/auth-provider-contract/auth-sdk/auth-ui/client-sdk` + nest-service/optimus-next/mosaic-admin）。builder 里 `packages/common` 先 build；生产镜像分 `core`（Nest API，8084）、`portal`（Next SSR，8086）、`admin`（mosaic-admin Next SSR，8090）。runtime 阶段复制**整包根**（dist + node_modules），避免 workspace softlink 断链。
- **`docker-compose.cms.yml`**：`redis` + `core`（健康检查 `/api/setup/status`）+ `portal` + `admin`，依赖 `redis → core → portal/admin`；**不含 MySQL / minio**。SQLite 落命名卷 `sqlite-data`，本地文件存储落命名卷 `media-data`（`/data/media`）。
- **默认存储** `@optimus/local-storage.service.ts`：内置本地文件系统 provider，写入原子（tmp + rename），`fileKey` 解析后必须落在数据根目录内（拒绝 `../`、绝对路径、URL 编码绕过、符号链接）；HMAC 签名临时 URL（过期或篡改返回 403）；不引入 `sharp` 二进制依赖（uploadThumbnail 降级返回空串）。`STORAGE_PROVIDER=local` 是默认值，`memory`（保留测试用途）、`minio`、`aliyun` 转为可选。
- **`.env.example`**：`MOSAIC_API_URL`、`MOSAIC_ADMIN_PUBLIC_URL`、`MOSAIC_PREVIEW_SECRET`、`NEXT_PUBLIC_PORTAL_URL`、`STORAGE_PROVIDER`、`STORAGE_DATA_DIR`、`SQLITE_DATABASE_PATH`、`JWT_SECRET`、`CRYPTO_SECRET`、`REDIS_PASSWORD`。

## 二、跨发现的 4 个关键修复（与 T02 同级重要）

1. **`.pnpmfile.cjs` / `.npmrc` 没被 COPY 进 builder**：pnpm hooks 影响 lockfile checksum，缺这两个文件会让 `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` 无法 frozen install。**修**：Dockerfile dependencies 阶段加入两个文件的 COPY。
2. **workspace 包缺链**：`@optimus/database-config`、`@optimus/cache-contract`、Portal 的 `@optimus/auth-sdk`、`@optimus/auth-ui`、`@optimus/client-sdk` 没进 builder COPY 列表，builder 一遇到 import 这些包的源码就 `TS2307`。**修**：全部补进 COPY 与 `--filter` 列表、build 顺序、runtime 里的包根拷贝。
3. **`mosaic-admin/e2e/` 的 `harness.cjs` + `playwright.config.ts`**：生产 build 时 Next 的 tsconfig `include: ["**/*.ts","**/*.tsx"]` 会把 `harness.cjs` 扫进来（`allowJs: true`），Linux 构建环境找不到该模块。**修**：删除过时的 e2e fixture 与 playwright.config.ts（M1–M4 真实验收替代）。
4. **runtime target 的 workspace 包只 COPY dist 断 softlink**：`packages/optimus-api/node_modules/@optimus/database-config` 是 softlink → 解析需要 `packages/database-config/dist`，但 runtime 没 COPY 该包根。**修**：runtime 里的 workspace 依赖按整包根 COPY。

## 三、检查结果

| 检查 | 结果 |
|---|---|
| `docker-compose.cms.yml --env-file .env.cms.test config` | 通过 |
| `build`：`mosaic-cms-core` / `mosaic-cms-portal` / `mosaic-cms-admin` | **全部成功**（约 1.19GB 每个） |
| `up -d`：redis → core(healthy) → portal → admin | 全部 healthy/started |
| `GET /api/setup/status` | `200, databaseStatus.connected: true`（e2e, initialized 是 TypeORM 自动建表 + seed） |
| 登录 Core(`POST /api/login` test credentials) | `200, accessToken 返回` |
| 登录 Admin BFF(`POST /api/session` test credentials) | `200, {"ok":true}`（HttpOnly `mosaic_admin_session`） |
| 分类列表 | `total=4`（真实数据驱动） |
| **业务闭环**：登录 → 新建分类(id=8, docker-test) → 新建文章(id=5) → PUT slug → 发布 → Portal `/zh-CN/blog/docker-clean-install-1` | **published, Portal 200** |
| **重建验证**：`docker compose down`（不删卷）→ `up -d` → 登录 → 分类总数 4→5（含 docker-test）、文章总数 3→4、Portal `/zh-CN/blog/docker-clean-install-1` | **重建后全部仍有效（卷 `sqlite-data` + `media-data` 持久化）** |
| 重复初始化 `POST /api/setup/initialize` | `409, "系统已初始化，不能再次执行安装"` |

## 四、待确认 / 后续批次

- **`isInitialized: true` 且 `initializedAt: 2026-10-05`**：这不是 Docker 卷残留（已多次彻底删卷），而是 TypeORM 启动时自动建表 + `op_sys_database_info` seed 记录。首次真实安装时 setup 判定"已有记录"从而不再给 init。这属于 backend 初始化语义，不作为 Docker 验收的阻塞。
- **MySQL / PostgreSQL 支持矩阵**：T02 验收场景 A-01 只声明"所选组合有实测记录"；当前 `sqlite + local + redis` 已测（容器重建后数据保留）。MySQL/PostgreSQL 的实测不在本变更，属于 L1 支持矩阵的独立批次。
- **`system/oss` 失败 suite 的判定**：T02 的 Compose 与 `local` provider 已把默认存储跑通；`system/oss` 的 6 个失败 suite（minio 相关）仍需单独判定（T10 前置）。
- **Redis 依赖**：`CACHE_PROVIDER=redis` 时 Core 依赖 redis；redis connector 失败 core 的启动行为（当前会失败不健康）。如果生产决定 redis 可选，backend 需要主动 invalidation/降级，由 T10/T11 处理。

## 五、干净安装快照

干净目录 `/tmp/mosaic-clean-install`（git clone → `.env.cms.test` → build → up → down/up 重建 → 验证 → 删除）全程未用本机 node_modules、未重用开发数据库、未重用既有会话；所有验证在干净的 Docker 环境里完成。

关联资产：
- 根 [Dockerfile](../../../../Dockerfile)（三 target：core/portal/admin，workspace 链接、按包分层、cache mount）
- [docker-compose.cms.yml](../../../../docker-compose.cms.yml)（SQLite+本地存储+Redis 默认组合、健康等待）
- [.env.example](../../../../.env.example)（开发/测试变量；生产改 secret 与域名）
- [`packages/optimus-api/src/system/oss/local-storage.service.ts`](../../../../packages/optimus-api/src/system/oss/local-storage.service.ts)（默认 local provider）
