# Tasks：T02 Docker 与首次安装

## 1. 镜像重做
- [ ] 根 Dockerfile 分 target：builder（含全部 workspace 包依赖+构建）→ core / portal / admin 生产镜像
- [ ] builder 里包含 `brand`、`site-contract`、`permission`、`mosaic-admin`、`common`、`client-sdk`、`auth-sdk` 等 M1–M4 依赖；`packages/common` 先 build
- [ ] 生产阶段不装 devDependencies；`MOSAIC_API_URL`、`NEXT_PUBLIC_PORTAL_URL` 等通过构建参数或运行时环境变量注入

## 2. Compose 与默认存储
- [ ] 新 `docker-compose.cms.yml`：`db`（SQLite 卷）、`redis`、`core`、`portal`、`admin`；**不含 MySQL / minio**
- [ ] 内置本地文件存储：`STORAGE_PROVIDER=local` + `STORAGE_DATA_DIR=/data/media`（命名卷）；minio/aliyun 改为可选
- [ ] 健康检查 + `depends_on`：Portal/Admin 等 Core ready（`/api/setup/status` 的 `databaseStatus.connected`）
- [ ] `.env.example` 更新：`MOSAIC_API_URL`、`MOSAIC_ADMIN_PUBLIC_URL`、`MOSAIC_PREVIEW_SECRET`、`NEXT_PUBLIC_PORTAL_URL`、`STORAGE_PROVIDER`、`STORAGE_DATA_DIR`、`DATABASE_TYPE=sqlite`、`SQLITE_DB_PATH=/data/sqlite.db`

## 3. 干净安装验收（新目录，不用本机依赖）
- [ ] 临时目录 git clone → `docker compose -f docker-compose.cms.yml up -d --build`
- [ ] Setup 成功（创建站点 + 首个管理员）；再次初始化返回 409
- [ ] 登录 → 新建分类 → 新建文章 → 上传封面 → 发布 → Portal 可见
- [ ] `docker compose down && docker compose up -d`（重建）→ 管理员、文章、分类、媒体文件仍在
- [ ] 浏览器验证：Portal 首页/博客列表/详情（真实内容）、Admin 分类/文章/媒体列表

## 4. 文档
- [ ] `docs/SELF_HOSTING.md`：干净安装步骤（依赖、命令、首次 Setup、重建、默认变量、可选 minio/对象存储启用方式）
- [ ] `verification.md`：clone 路径、构建日志关键行、Setup/登录/重建验证结果、浏览器验收截图

## 附注（明确不做）
- MySQL / PostgreSQL / 高可用 / 多实例
- agent-service / partner-service / order-service 等 L2 子应用纳入基础组合
- minio 对象存储默认启用（改为可选）
