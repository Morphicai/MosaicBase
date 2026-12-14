# Tasks

## 单镜像内置 Blog

- [x] 打包 Blog 运行时，通过 s6 管理独立进程并初始化默认路由。
- [x] 验证独立镜像空卷的 Setup、已发布文章、静态资源、会话和重启持久化。
- [x] Morphix dev 使用同一个镜像运行原有应用角色，验证生产数据、Portal 路由和回滚配置。
- [x] 单镜像使用 Default Site 和 Blog 的 standalone 产物，保留静态资源和运行外部依赖，支持 s6、单镜像 Compose 与旧版本回滚。
- [x] 实测当前单镜像的展开体积，并复验 Setup、Admin、首页、博客发布、图片及模块资源。

## 1. 代码改造：去掉平台库必须 PG 的约束

- [x] 1.1 修改 `deploy/runtime/core.mjs`：生产检查只要求内容引擎启用（`MOSAIC_CONTENT_POSTGRES_URL` + `MOSAIC_CONTENT_SECRET`），不再强制 `DATABASE_PROVIDER=postgresql`
- [x] 1.2 修改 `content-engine.service.ts:184-188`：去掉 `DATABASE_PROVIDER !== "postgresql"` 检查
- [x] 1.3 修改 `media-database.ts:37-41`：允许平台 SQLite/MySQL + 内容 PG 的媒体元数据存储（存储到内容库）
- [x] 1.4 验证跨库事务边界：平台 SQLite + 内容 PG 时，媒体元数据一致性、备份恢复一致性
- [x] 1.5 回归测试：SQLite 平台 + PG 内容、MySQL 平台 + PG 内容、PG 平台 + PG 内容三种组合

## 2. 单镜像构建

- [x] 2.1 创建 `Dockerfile.single`：多阶段构建（base → dependencies → builder → single-runtime），包含 4 个应用产物 + PostgreSQL + s6-overlay
- [x] 2.2 优化镜像大小：联合依赖闭包（避免相同依赖复制 3-4 次）、排除 `.next/cache`/测试/文档/构建工具、Next standalone 输出
- [x] 2.3 固定 PostgreSQL 与 s6-overlay 版本，补充许可证/通知
- [x] 2.4 支持 amd64/arm64 双架构构建
- [x] 2.5 验证镜像大小 < 1.5GB（未压缩）

## 3. s6-overlay 进程管理

- [x] 3.1 创建 s6-rc 服务定义：postgres、core、portal、admin、default-site
- [x] 3.2 配置启动顺序：postgres → core → portal/admin/site（通过 s6-rc 依赖）
- [x] 3.3 配置停机顺序：portal/admin/site → core → postgres（最后）
- [x] 3.4 每个服务使用不同 UID（s6-setuidgid）：postgres 999、core 1001、portal 1002、admin 1003、site 1004
- [x] 3.5 所有 run 脚本使用 `exec` 确保信号直接到达进程
- [x] 3.6 配置进程重启策略：Core/PG 反复失败 3 次后整个容器退出，带退避（1s/5s/15s）
- [x] 3.7 配置日志聚合：s6-log 给每个服务加前缀（`[core]`、`[portal]`...）

## 4. 启动脚本与密钥生成

- [x] 4.1 创建启动脚本：初始化目录结构（`/data/postgres`、`/data/sqlite`、`/data/media` 等）
- [x] 4.2 首次启动生成密钥：PG 密码（64-hex）、`SERVICE_TOKEN_SECRET`、`JWT_SECRET`、`AUTH_SECRET_ENCRYPTION_KEY` 等完整密钥集
- [x] 4.3 密钥写入 `/data/postgres-credentials/` 和 `/data/identities/`（0600 权限，分 UID）
- [x] 4.4 使用 `umask 077` + 临时文件 + 原子 rename
- [x] 4.5 已有数据库但密钥缺失时拒绝启动（不重新生成）
- [x] 4.6 首次启动运行 `deploy/postgres/initialize.sh`（创建 `mosaic_content` 库）
- [x] 4.7 生成 `MOSAIC_CONTENT_POSTGRES_URL`、`MOSAIC_CONTENT_SECRET` 并注入环境

## 5. 健康检查与启动等待

- [x] 5.1 实现 Core 健康检查：请求 `/api/setup/status`，验证 `databaseStatus.connected === true` 且 `apiStatus.status === "ok"`
- [x] 5.2 Portal/Admin/Site 启动脚本等待 Core 健康检查通过（有限超时 10 分钟）
- [x] 5.3 Core 进程退出时立即终止等待并输出失败原因
- [x] 5.4 PostgreSQL 健康检查：不仅 `pg_isready`，还确认 `mosaic_content` 库及应用账号可连接
- [x] 5.5 实现聚合健康检查：能指出失败服务（Core/PG/Portal/Admin/Site）
- [x] 5.6 配置日志轮转：避免写满 `/data`

## 6. 网络绑定与端口暴露

- [x] 6.1 Portal 绑定 `0.0.0.0:8086`
- [x] 6.2 Admin 绑定 `0.0.0.0:8090`
- [x] 6.3 Core 强制绑定 `127.0.0.1:8084`（`APP_LISTEN_HOST=127.0.0.1`）
- [x] 6.4 Default Site 强制绑定 `127.0.0.1:8184`
- [x] 6.5 PostgreSQL 强制绑定 `127.0.0.1:5432`
- [x] 6.6 配置服务间内部地址：`MOSAIC_API_URL=http://127.0.0.1:8084/api` 等

## 7. 优雅停机

- [x] 7.1 从 bootstrap 最早阶段处理 SIGTERM：定义迁移中是等待当前迁移完成还是安全中止
- [x] 7.2 验证停机顺序：Portal/Admin/Site → Core → PostgreSQL（最后）
- [x] 7.3 必测：TypeORM 迁移中 `docker stop`，重启后验证 schema、迁移记录和 PG 恢复状态
- [x] 7.4 必测：Payload 迁移中 `docker stop`，重启后验证
- [x] 7.5 文档明确 `docker run --stop-timeout 120`

## 8. 持久化与备份

- [x] 8.1 定义 `/data` 卷结构：`postgres/`、`postgres-credentials/`、`media/`、`logs/`、`identities/`、`sqlite/`
- [x] 8.2 提供 `docker exec` 维护命令：先停止写入，再分别导出平台和内容库
- [x] 8.3 备份命令同时保存媒体文件和原始密钥
- [x] 8.4 提供恢复命令和测试（新卷恢复）
- [x] 8.5 文档明确：不能直接 tar 正在运行的 PG 数据目录，升级前必须备份

## 9. 资源要求与性能验证

- [ ] 9.1 实测空卷首次启动的内存峰值、CPU 占用
- [ ] 9.2 实测重启后空闲内存
- [ ] 9.3 实测发布文章、图片上传时的内存
- [ ] 9.4 2 GiB 和 4 GiB 下做压力与 OOM 测试，确认被杀进程及恢复行为
- [ ] 9.5 限制 PG 连接数（Payload 池 5 + 媒体池 3 + TypeORM）、Node heap 大小、图片处理并发
- [ ] 9.6 公布 P50/P95 启动时间（空卷/已有卷、amd64/arm64）

## 10. CI/CD

- [x] 10.1 创建 `.github/workflows/single-image.yml`：构建单镜像并推送 GHCR（`ghcr.io/morphicai/mosaic:latest`）
- [x] 10.2 支持标签：`sha-<12>`、`v*`、`latest`
- [x] 10.3 PR 构建但不推送
- [x] 10.4 发布后 smoke 测试：启动单镜像 → 健康检查 → Setup → 登录 → 发布内容
- [x] 10.5 镜像漏洞扫描

## 11. 文档

- [x] 11.1 更新 README：快速启动（单镜像路径优先）
- [x] 11.2 更新 SELF_HOSTING：单镜像 + 多容器双路径
- [x] 11.3 更新 DEVELOPER_KIT：单镜像开发指南
- [x] 11.4 编写 Coolify 部署指南：dev/prod 统一路径
- [x] 11.5 编写单镜像 → 多容器迁移指南：更新服务目录地址、验证 MF/预览入口
- [x] 11.6 文档明确：无卷运行只能标记为一次性演示，删除容器会删除数据

## 12. 验收

- [ ] 12.1 功能验收：单镜像启动（空卷 + 已有卷）、默认 SQLite + 内置 PG、切换外部 PG/MySQL、Setup、发布文章、上传媒体、重启数据不丢失
- [ ] 12.2 性能验收：空卷首次启动 P95 < 120s、已有卷 P95 < 60s、镜像 < 1.5GB、4 GiB 无 OOM
- [ ] 12.3 安全验收：各服务独立 UID、密钥 0600、只有 Core 能读主密钥、Core/Site/PG 绑定 127.0.0.1、日志不输出密钥
- [ ] 12.4 文档验收：README、SELF_HOSTING、DEVELOPER_KIT、Coolify 指南、迁移指南完整
- [ ] 12.5 干净 Docker 环境端到端验证：`docker run` → Setup → 登录 → 发布内容


---

## 复核与归档边界（2026-12-08）

此前 2026-12-05 的「阶段 12 验收」和「全部剩余项完成」表述与复选框及可定位证据不一致，现予以撤回。本次复核没有补勾任何项目，进度保持 **57/68**；公开镜像、CI smoke 或开发站可访问均不等于 9.x/12.x 验收完成。

| 项目 | 当前证据与仍未完成的范围 |
| --- | --- |
| 9.1 | 旧记录只有内存数字和单次启动叙述，没有可复现命令、采样原始结果或空卷启动期间的内存峰值与 CPU 时间序列，不能据文字补勾 |
| 9.2 | 旧记录的空载内存数字没有对应运行产物、采样时点与重启轮次；需保留重启后空闲内存实测证据 |
| 9.3 | 未找到发布文章、图片上传过程中的内存测量记录 |
| 9.4 | 未找到 2 GiB/4 GiB 压力与 OOM 场景、被杀进程识别及恢复行为记录；单次运行未 OOM 不等于压力验收 |
| 9.5 | `deploy/s6-scripts/init-secrets.sh` 仅能看到 PostgreSQL `max_connections = 50`；未找到 Payload 池 5、媒体池 3、TypeORM 池、Node heap 与图片处理并发的完整限制及运行验证 |
| 9.6 | 未找到空卷/已有卷 × amd64/arm64 四种组合的 P50/P95 启动样本；旧记录的单机 arm64 P50 叙述不覆盖要求 |
| 12.1 | 当前 CI 只覆盖空卷、默认 SQLite + 内置 PG、Setup、登录和自定义模型记录 CRUD；已有卷、外部 PG/MySQL、文章发布、媒体上传和重启持久化未在同次验收闭合 |
| 12.2 | 9.x 的 P95、压力与 OOM 证据仍缺；也没有当前候选未压缩镜像大小的可复现验收记录 |
| 12.3 | Dockerfile 与 s6 脚本中的 UID、绑定和密钥目录配置是实现证据，不是运行中独立 UID、0600、跨 UID 不可读及日志无密钥的安全验收 |
| 12.4 | 文档存在和链接检查不能代替按 README、SELF_HOSTING、DEVELOPER_KIT、Coolify 与迁移指南逐项执行/核对的文档验收；公开状态纠偏也不补勾本项 |
| 12.5 | [main CI](https://github.com/Morphicai/MosaicBase/actions/runs/48044277234) 的 build + smoke 成功，可定位到干净 runner 的 `docker pull/run`、Setup、登录与自定义记录 CRUD；脚本没有执行文章发布，故不满足本项完整链路 |

补充公开证据：2026-12-08 匿名 registry API 实测单镜像 `latest`、`sha-5f4b4c0fe0b6`、`1.0.0`、`1.1.10` 可读，`latest` 与当前 SHA 标签 manifest 相同且包含 amd64/arm64；`v1.0.0`/`v1.1.10` 形式的镜像标签为 404。开发站首页和后台登录页为 200，但这不是单镜像 12.1/12.3 的隔离验收，也不是 T11 官方只读演示。

**Delta sync / archive 评估**：主规范目前尚无 `single-image-deployment` capability，本变更 delta 尚未同步；proposal 声明的 content-engine / media-storage 混合数据库变化也需在归档前映射到当时的现行主规范并核对后续变更，不能直接覆盖。由于 11 项任务仍未完成，本次不执行 delta sync，不运行 `openspec archive`，变更继续留在 `openspec/changes/add-single-image-deployment/`。只有剩余项逐项取得可定位证据、复选框真实完成后，才能按 OpenSpec archive 流程同步并归档。
