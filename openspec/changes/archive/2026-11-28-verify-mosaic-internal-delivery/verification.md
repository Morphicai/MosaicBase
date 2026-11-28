# 内部交付复验

2026-11-28，macOS ARM64、OrbStack、Node 22、pnpm 9。预演从当前工作区构建 11 个 SDK 包、Browser/Node MF 及 5 个应用镜像，另使用官方 PostgreSQL 镜像。预演证据标记为 `local-rehearsal`，提交字段只是工作区 HEAD，不代表未提交代码已进入候选。

```sh
node scripts/verify-internal-delivery.mjs --out /tmp/mosaic-delivery-rehearsal --rehearsal
```

- 隔离 Compose 从空卷运行。Setup 前没有管理员，Setup 和实际账号登录成功；旧内容表无双写。可选博客单独安装，Portal 正常转发。
- 独立 Next.js 不在 Mosaic 工作区。校验 Kit 后复制实际 tarball，生成自己的锁文件，再以冻结锁文件离线安装。生产构建经 Portal 的公开接口读取，无业务服务身份和管理 Cookie。
- 中文文章通过 Admin BFF 登录、保存并发布。独立 SSR 同时验证中英文标题、名称语言、正文和共享名额。元数据草稿从 50 改为 75 时仍显示 50，发布后两种语言均读到 75。重建容器后再次读到 75，Core 外接 PostgreSQL 配置复验通过。
- 默认轮次验证了 Node MF 执行和 Browser 注册表启用状态。未在该轮执行 Browser MF；可用 `--browser` 加跑现成的页面流程。当前体验实例保持运行，未复用其数据卷。
- 正式命令在未提交工作区按预期拒绝。本轮预演记录不作为候选证据。

复跑入口和输出说明见[内部交付指南](../../../../docs/RELEASING.md#verify-internal-delivery-to-an-existing-app)。

## 源码开发模式复验

同日在独立源码目录验证 `pnpm dev:cms --postgres`。从没有既有依赖或 `.env.local` 的目录开始，执行 `pnpm install --frozen-lockfile`，按开发指南先构建 `brand`、`site-contract` 和 MF，再构建应用依赖。临时 PostgreSQL 实例提供全新的平台库和内容库，通过 `MOSAIC_DEV_CORE_PORT`、`MOSAIC_DEV_PORTAL_PORT`、`MOSAIC_DEV_SITE_PORT` 和 `MOSAIC_DEV_ADMIN_PORT` 为四个源码进程分配空闲回环端口。

- 确认空库返回未初始化，Admin 的 `/setup` 返回 200。初始化管理员后成功登录，写入首页标题，并断言 Portal 首页 SSR 返回该值。
- Portal 的 `/api/public/mf/registry` 返回已启用的 `content.articles`。验收退出后停止源码进程，清理临时 PostgreSQL、数据卷和本地凭据文件。现有体验实例独立运行。
- 同一源码目录另以默认 `pnpm dev:cms` 和全新 SQLite 文件运行，验证空库 Setup、登录、Portal SSR 显示站点名称及 MF 注册表。体验站的登录页、首页和博客在复验后均返回 200。

复跑所需的配置、构建顺序和端口参数见[本地开发环境](../../../../docs/ENVIRONMENT.md)。本机运行日志位于 `.dev/mosaic-source-dev-rehearsal-r3.log`（PostgreSQL）和 `.dev/mosaic-source-dev-sqlite-rehearsal.log`（SQLite）。

## 正式内部候选

2026-11-28，候选 `008f5aec40873a4f5fef4177299689abe7343d6b`（基于 `26d94c81`）在独立干净检出中完成冻结锁文件安装和正式验收，输出为 `internal-candidate`，`sourceDirty` 为 `false`。首次干净运行发现本机执行的博客登记脚本依赖未编译的 `@mosaic-base/common`；修正后，验收入口自动构建该依赖，并从另一份没有本地构建产物的检出重跑了完整流程。

- 空卷 Setup、登录、Payload 写入和发布、可选博客登记均通过。仓库外 Next.js 用实际 SDK tarball 和自己的锁文件做生产构建，验证双语文章、元数据草稿隔离及发布后的值；保留卷重建后仍能读取相同内容。外接 PostgreSQL 配置复验通过。
- Node MF 实际读取元数据和内容记录通过。Browser MF 注册表修订号为 `3`，记录了当前选中的入口；此轮未执行浏览器端 MF。
- 已复核 Git 提交和检出状态、Kit 清单及 11 个包的 SHA-256、5 个 Mosaic 运行镜像和 PostgreSQL 镜像的 ID。Kit 清单 SHA-256 为 `5e0ff067f12b84708a09679030dd3a28afdbb8949c367c1d96efb61ca9ed3454`。
- 临时验收栈的容器和数据卷已清理；现有体验站登录页、首页和博客仍返回 HTTP 200。

本机候选及证据保存在 `.dev/mosaic-internal-candidate.2nmpqpdQ/`：`mosaic-internal-candidate.bundle` 可在已有基线提交的仓库中恢复候选，`scope.json` 记录快照范围，`evidence/verification.json` 记录正式结果，`verification.log` 保留运行日志。候选和镜像仅在本地保留。
