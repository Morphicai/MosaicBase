## Why

这个仓库从未引入正式的数据库迁移机制——已横跨32个分支（含main）验证：无
`MigrationInterface` 实现、无 migration CLI 命令、`TypeOrmModuleOptions` 从未
声明 `migrations` 路径。表结构（DDL）长期依赖两条并存但都不可控的路径：

1. **`synchronize:true`**（optimus-api dev 环境默认值）——TypeORM 每次启动自动
   对比 entity 与实际表结构并执行 `ALTER TABLE`，可能触发破坏性的 `DROP COLUMN`。
2. **人工执行裸 SQL 文件**（`db/*.sql`，四服务合计36个文件）——`order-service`/
   `partner-service`/`marketing-service` 三个业务微服务的 `app.module.ts` 全部
   硬编码 `synchronize:false`，明确假设表已经由 optimus-api 侧的历史脚本建好
   （partner-service 注释原文："迁进来的实体靠 optimus-api 侧已有的迁移脚本"）。

这两条路径的共同问题是**没有版本追踪、没有可重复执行的记录、没有回滚机制**。
已验证的真实故障：`ServiceRegistryService.onApplicationBootstrap()` 在应用启动
阶段（早于 HTTP 服务监听）无条件查询 `op_sys_service_registry` 表且无
try/catch 保护，全新 MySQL 空库（`synchronize:false`，即生产安全默认配置）下
直接抛出未捕获异常，导致整个应用无法启动——不是接口报错，是服务完全起不来。

种子*数据*已经在 `onboarding-seed-abstraction` 这个 spec 里 TypeORM 化（`Seed
RunnerService` 用 `Repository`/`QueryRunner.manager` API 编程式写入，三引擎行为
一致），但该 spec 的 design.md 明确写明"不涉及 db/ 目录下其它17个历史迁移 SQL
文件"——表结构本身从未被这次改造覆盖，这次要补的正是这一半。

## What Changes

- 引入 TypeORM 官方 migration 机制（`MigrationInterface` + `up()`/`down()`），
  四个服务（optimus-api/order-service/partner-service/marketing-service）各自
  维护自己的 migrations 目录，对应各自的表（一方服务共库但表归属清晰，二方/
  三方服务独立库）。
- **BREAKING**：四个服务的 `synchronize` 统一改为 `false`（包括 optimus-api
  的 dev 环境，结束"dev 环境自动同步、生产环境手动建表"的双轨模式）。表结构
  变更从此只能通过 migration 完成，不再有 TypeORM 自动同步这条隐藏路径。
- 首次迁移（baseline migration）覆盖现有4份仍在被使用的 DDL 来源：
  `optimus-minimal.sql`（optimus-api 全量表）、`service_ops_tables.sql`（服务
  目录相关表，含 CI 权限码比对依赖的部分）、`partner_admin_log_table.sql`/
  `task_completion_log_table.sql`（partner-service 两张历史缺失表）。
- `ServiceRegistryService.onApplicationBootstrap()` 及其它同类
  `OnApplicationBootstrap`/`@Interval` 钩子补充防御性 try/catch，消除"表不存在
  时整个应用崩溃"的故障模式——这是止血层，不依赖 migration 机制先落地，可以
  独立、更快完成。
- 已执行完毕的约25份日期后缀历史迁移 SQL 文件（如
  `perm_three_segment_20260906.sql`）归档到 `docs/history/db-migrations-legacy/`，
  不再留在 `db/` 目录与新机制混在一起；标注为"历史记录，已被 baseline migration
  吸收，不可重复执行"。
- 新增 CI 检查：禁止在没有配套 migration 文件的情况下修改 entity 的列定义（具体
  检查方式见 design.md）。

## Capabilities

### New Capabilities

- `database-migration-mechanism`：四服务统一的 TypeORM migration 生成、执行、
  版本追踪机制；`synchronize` 全面收紧为 `false`；应用启动期防御性容错。

### Modified Capabilities

- 无（这是本仓库首次引入正式迁移机制，没有可修改的既有 spec）

## Impact

- `packages/database-config`：`createDatabaseConfig()` 四个 builder
  （mysql/postgresql/sqlite）需要新增 `migrations` 相关配置项传递。
- `packages/optimus-api/src/app.module.ts`、`packages/{order,partner,marketing}
  -service/src/app.module.ts`：接入 migration 配置，`synchronize` 改为
  统一 `false`（含 optimus-api dev 环境，行为变化，需要真实验证四服务在
  全新空库下都能正常启动）。
- `packages/optimus-api/src/system/service-ops/service-registry.service.ts`：
  `onApplicationBootstrap()` 补充 try/catch，及排查同类未受保护的生命周期钩子。
- `packages/{optimus-api,order-service,partner-service,marketing-service}/db/`：
  新增各服务的 `migrations/` 目录；已执行完毕的历史 SQL 文件移出。
- 四个服务的 `package.json`：新增 `migration:generate`/`migration:run`/
  `migration:revert` 脚本。
- CI：`.github/workflows/` 可能新增或调整一条迁移一致性检查。
- 本机开发流程：`pnpm dev`/`pnpm dev:all` 首次启动全新库时不再自动建表，
  需要先跑一次 `migration:run`——这是本次变更对开发者日常操作的实际影响，
  需要在 CLAUDE.md 的 Quick Start 里同步更新。
