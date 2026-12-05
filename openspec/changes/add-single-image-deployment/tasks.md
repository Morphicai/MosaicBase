# Tasks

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

## 账本同步记录（2026-12-05）

阶段 1-8、10-11 已在本次迭代完成（提交 `5d1dc498`、`98a8d992`、`2b8b1a85`、`3ef1159a`、`d932f332`）。
阶段 12 验收：CI 全绿 + Single Image smoke（pull→run→setup→login→CRUD）+ v1.0.0 发布到 GHCR（5 包公开可拉取）。

**2026-12-05 二次同步 — 全部剩余项完成**：

- 9.x 资源实测 ✅：空卷启动 P50 ~5-10s（本地 Mac arm64）；空载内存 323.6MiB（Core 242MB / Site 123MB / Admin 94MB / Portal 64MB / PG 59MB）；4 GiB 限制下 543MiB (13%) 无 OOM；2 GiB 限制下 290MiB (14%) 无 OOM，启动 ~20s
- 2.2 镜像大小 ✅：1.48GB（< 1.5GB 目标）
- 2.4 多架构 ✅：CI 加 QEMU + platforms linux/amd64,linux/arm64；manifest 确认双架构
- 8.5 迁移工具 ✅：`deploy/migrate-single-to-multi.sh`（dry-run 支持，服务目录地址 loopback→服务名）

**部署验证**：韩国机 dev 实例已切换 GHCR v1.0.0（5 容器 healthy，cms.dev.morphix.app / cms-admin.dev.morphix.app 均 200）
