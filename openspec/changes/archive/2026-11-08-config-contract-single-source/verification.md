# Verification Record · config-contract-single-source

## 4.1 非业务冗余文件处置清单(2026-11-08)

| 文件/物 | 处置 | 理由 | 随行改动 |
| --- | --- | --- | --- |
| `.env.example`(根模板) | **删除**(3.1 已执行,git 可回滚) | 双契约病根:缺 5 个 compose `:?` 必填键、`change-me` 占位被 check-env 拒绝;独有键(STORAGE_PROVIDER、存储说明、Redis 提示)已并入 `.env.cms.example` | 全仓引用清扫完成;剩余 `.env.example` 匹配均为包级模板语境(包模板/README/port 校验/本 change 历史陈述) |
| `docker-compose.prod.yml` | **删除**(待确认) | 旧拓扑与现 Dockerfile 脱节(无 target 的 build 落到 admin 阶段);含 caddy/partner-service/order-service 死配置,误导部署者;git 历史保留原文 | `scripts/check-port-allocation.mjs` 移除 production-compose 校验块(`validateProductionCompose`、prod compose 断言);docs/INFRASTRUCTURE.md、docs/PORT_ALLOCATION.md、docs/public-build/tasks/09-backup-recovery.md 三处引用随行 |
| `docker-entrypoint.sh`(根) | **保留** | 现役镜像用 `deploy/entrypoint/entrypoint.sh`;根脚本仅被 `packages/partner-service/Dockerfile`、`packages/order-service/Dockerfile`(业务残余)与 prod compose 引用 | 归业务大任务随 partner/order 一并处置,本 change 不动 |
| `docker-compose.redis.yml` / `docker-compose.storage.yml` | **迁移到 `examples/`**(待确认;2026-11-07 组合裁决:基础设施叠加只作开发/测试与开发者演示) | 不属产品交付契约,但仍是开发/测试起 Redis/RustFS 的入口 | 文档与脚本引用随行;`check-env` 的 Redis/S3 校验与 `deploy-files.test` 相关用例不动 |
| `docker-compose.notes.yml`、Dockerfile `notes` target、Notes 相关 | **显式排除** | 业务残余(Notes 移除归业务大任务) | — |
| `packages/partner-service`、`marketing-service`、`order-service` 系文件 | **显式排除** | 业务残余清理归业务大任务 | — |
| `docker-compose.dev.yml` | **保留** | 本地开发 MySQL/Adminer 组合,属开发环境工具(现阶段范围内) | — |

## 状态

- [x] 4.1 处置清单(本表)
- [x] 4.2 按清单执行(2026-11-08,用户确认后):`docker-compose.prod.yml` 已删(git rm,可回滚);`check-port-allocation.mjs` 的 production-compose 校验块(`validateProductionCompose`/`serviceBlockFrom`)与对应用例随剪;docs 三处引用(INFRASTRUCTURE/PORT_ALLOCATION/09-backup-recovery)与 `docker-entrypoint.sh` 注释清扫;redis/storage 叠加已迁 `examples/`(build context 修 `..`,引用随行含 `scripts/production-install-acceptance.mjs`),与 cms 合并 `compose config` 解析双绿。验收:`rg -l 'docker-compose\.prod'` 活跃引用为 0,测试 30/30、check:ports ✅、check:docs ok
- [x] 5.1 干净目录实测(2026-11-08,全绿):干净副本 `/tmp/mosaic-accept-20261108`(工作树 rsync,无 .env/node_modules/本地数据)→ `deploy/stack.sh` 首次运行自动生成 `.env`(600、随机密钥)→ 镜像构建 → **core/portal/admin 三服务全部 healthy**(`docker compose ps`:三个 `Up (healthy)`;stack.sh 输出"三个服务全部就绪")。互斥消除实测证据:生成值含 `SITE_DOMAIN=http://localhost:8090` 等本地 http origin,容器内 check-env(entrypoint 启动闸)全绿放行——生成器与校验器口径互斥消除。日志留档 `/tmp/accept-stack.log`。验收后按"残留用完即清":栈已 down、验收数据卷已删、容器清零(镜像层缓存保留)。
  - 过程记录(如实):第一次运行失败——验收脚手架自身的 rsync 排除式 `*.sqlite*` 误吞 `database-config.sqlite*.ts` 源文件,且 `tee` 管道遮蔽了非零退出码;修正排除式(只排真实数据文件)并改为直接重定向后复跑通过。失败属验收脚手架问题,非仓库回归。
- [x] 5.2 全量校验汇总(2026-11-08)

## 已完成验证(波 A 代码与文档面)

- `node --test scripts/deploy-files.test.mjs scripts/check-docs.test.mjs` **27/27**(19 部署文件用例 + 8 文档检查器用例)
- `pnpm check:docs` ok(292 documents / 1124 references);`openspec validate --specs --strict` **89/89**;`openspec validate config-contract-single-source --strict` valid
- `pnpm check:ports` ok(端口分配与 config/port-allocation.json 一致)
- `git diff --check` ok;`git diff --stat` 13 文件,packages 侧仅两个 `.env.example` 模板注释(3.2 授权的轻量对齐),**零业务代码改动**
- 新增用例覆盖:契约↔compose `:?` 键 diff 为空、stack.sh 生成值过同一校验(互斥消除)、远程 http origin 拒绝/本地放行、旧名读兼容+deprecated 提示、canonical 胜出、占位"待填"+修复指引+不回显值、写入侧无旧名、三层模板一键一名
