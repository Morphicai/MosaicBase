# 数据库历史迁移脚本归档（db-migrations-legacy）

本目录归档四个服务（optimus-api/order-service/partner-service/marketing-service）
在引入正式 TypeORM migration 机制（`database-migration-mechanism` openspec 变更）
之前，通过手写 `.sql` 文件 + 手动执行完成的历史数据库变更脚本。

## 这些文件的状态：历史记录，已被 baseline migration 吸收，不可重复执行

- 归档目录里的每一份文件，其建表/建索引/建外键效果，**已经完整体现在**对应
  服务 `src/migrations/` 下的 baseline migration 文件里（`up()` 方法会从
  全新空库直接建出跟这些历史脚本累积执行后完全一致的表结构）。
- **不要重新执行**归档目录里的任何文件——全新环境的建表现在唯一入口是
  `pnpm migration:run`。这些历史文件里的 `CREATE TABLE IF NOT EXISTS`/
  `ALTER TABLE`/一次性数据修正语句，混在一起重复执行没有意义，部分语句
  （如权限码 INSERT）在新机制下已由 `src/shared/database/seed-definitions.ts`
  （optimus-api）取代。
- 保留这些文件**只是为了保留历史记录和可追溯性**——想知道某张表的某个字段
  是什么时候、因为什么原因加上去的，可以在这里找到对应的历史脚本和其头部
  注释里记录的背景。

## 为什么不是所有 `.sql` 文件都在这里——三类例外

以下几类文件**故意没有归档**，仍留在各服务原来的 `db/` 目录（如果目录已空则
该目录已被删除；`optimus-api/db/` 下仍保留少数文件），原因分别是：

1. **仍在被代码/CI 实际读取，不能移动**：
   - `packages/optimus-api/db/service_ops_tables.sql` —— 被
     `scripts/check-perm-codes.mjs` 在 CI 运行时扫描读取，用于提取
     `op_sys_service_registry` 表里的 `perm_code` 做权限码合法性校验。
     这个文件的角色已经从"建表脚本"变成"CI 静态数据源"，两者不是同一件事，
     不能因为引入 migration 机制就连带归档。

2. **人工阅读参考文档，保留但已更新头注释说明当前状态**：
   - `packages/optimus-api/db/optimus-minimal.sql` —— 曾经是本地开发环境
     手动导入数据库结构+种子数据用的文件。DDL 部分已被
     `src/migrations/1732000000000-Baseline.ts` 取代；种子数据部分已被
     `seed-definitions.ts` 取代。保留作为人工阅读用的表结构参考文档，
     不再被任何代码或 CI 读取（`scripts/doctor.sh` 曾经引用过这个文件，
     该脚本本身已经失效并已删除，见下方"意外发现"一节）。

3. **执行状态不确定，无法判断是否已在任何环境真正执行过，保留在原位等待
   人工确认**（不归档的理由正是"归档=不可重复执行"这个语义跟它们的不确定
   状态相冲突——如果它们其实还没在生产执行过，归档会让人以为不需要再管）：
   - `packages/optimus-api/db/order_service_permission_cleanup_20260912.sql`——
     实测开发库 `op_sys_role_menu` 表里 `platform:order:read` 权限码**仍然
     存在**（2 条记录），说明这份清理脚本在本机开发库上没有执行过。
   - `packages/optimus-api/db/simple_json_migration_20260917.sql` ——
     实测开发库两个受影响字段的物理列类型状态不一致
     （`op_sys_service_event.payload` 已经是 `text`，但
     `op_biz_order.extras_params` 仍是 `json`），说明这份迁移在本机开发库
     上是**部分执行**状态。
   - 这两份文件面向的是"针对已有数据的存量清理/类型对齐"，跟 baseline
     migration（只反映当前 entity 对应的表结构定义）是两类不同的操作，
     baseline 不会覆盖它们要做的事——它们仍然是需要在目标环境（视实际情况
     判断是否已执行过）人工执行一次的独立迁移。

## 归档时意外发现的问题（记录在此，不属于 db-migrations-legacy 归档本身，
留痕以避免遗忘）

`scripts/doctor.sh`（`pnpm doctor`）在检测到数据库为空时会尝试执行
`packages/optimus-api/db/optimus-minimal.sql` 来初始化表结构和数据，但该脚本
内部引用的 `docker-compose.local.yml` **文件不存在**（仓库当前只有
`docker-compose.dev.yml`/`docker-compose.prod.yml`），意味着这个脚本从很早
之前就已经无法正常运行到这一步，是失效的死代码。经确认后**已直接删除**
（不修复）：它想做的事已经被 `pnpm docker:dev` + 四服务各自的
`migration:run` + `CLAUDE.md` Quick Start 完整覆盖，继续维护一份等价但
格式不同的脚本容易再次 drift（这正是它今天变成死代码的原因）。同时移除了
`package.json` 里的 `doctor` 命令、`CLAUDE.md` 里对它的引用，以及
`packages/optimus-next/src/app/docs/installation/page.tsx`（面向真实用户的
产品安装文档页）里同样过时的 `npm run doctor`/`docker-compose.local.yml`/
`optimus-minimal.sql` 手动初始化说明段落，改为指向 `pnpm docker:dev` +
`migration:run`。

## 目录结构

```
docs/history/db-migrations-legacy/
├── README.md                    本文件
├── optimus-api/                  27 份历史脚本（含 seeds/ 子目录 1 份）
├── order-service/                 2 份历史脚本
├── partner-service/                3 份历史脚本
└── marketing-service/              1 份历史脚本
```
