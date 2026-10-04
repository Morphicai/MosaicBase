
## 1. 止血：修复应用启动崩溃（独立于 migration 机制，可先落地）

- [x] 1.1 `ServiceRegistryService.onApplicationBootstrap()` 补充 try/catch，
      表不存在时记录明确错误日志、应用继续启动，不再整体崩溃
- [x] 1.2 排查 `ServiceManifestService`、`ServiceProbeService` 等其它
      `OnApplicationBootstrap`/`@Interval` 实现，确认是否有同类未受保护的
      数据库查询，逐一补充防御
      （排查结论：两者均已有 `.catch()` 兜底——`ServiceManifestService`
      对 `ensureBuiltinSubappsRegistered()` 和 `fetchAll()` 分别接
      `.catch(logger.warn)`；`ServiceProbeService` 对 `probeAll()` 同样
      接 `.catch(logger.warn)`。均不会阻断应用启动，无需修改）
- [x] 1.3 真实复现验证：用 mock repo 模拟 `findOne()` 抛出
      "Table doesn't exist" 异常（等价于真实数据库里表不存在的报错），
      新增 2 个单测钉住 `onApplicationBootstrap()` 的行为——异常时不
      向上抛错、正常时行为不变。`service-registry.spec.ts` 53/53 通过，
      optimus-api 全量 49 套件 500/500 通过（较改动前 498 个多 2 个
      新增测试，无回归）。真实 MySQL 全新空库的端到端验证留待 baseline
      migration（第3组任务）完成后一起做，此时才能验证"迁移执行后表
      存在、应用正常启动"这个完整闭环

## 2. `@optimus/database-config` 新增 migrations 支持

- [x] 2.1 `DatabaseConfigOptions` 新增 `migrations` 字段
- [x] 2.2 `buildMysqlConfig()`/`buildPostgresConfig()` 新增 `migrations`
      参数并传递到返回的 `TypeOrmModuleOptions`
- [x] 2.3 `buildSqliteConfig()` 保持 `synchronize:true` 不变（Decision 5），
      但同样接受并传递 `migrations` 参数以保持接口一致
- [x] 2.4 `createDatabaseConfig()` 组装逻辑里合并 `migrations` 字段
- [x] 2.5 `@optimus/database-config` 现有测试补充 migrations 字段的
      传递验证（不要求真实执行迁移，只验证配置对象组装正确）
      （新增4个测试：三分支透传验证 + 不传时不出现该 key；全量
      29/29 通过，含原有25个测试无回归）

## 3. optimus-api 接入 migration

- [x] 3.1 `app.module.ts` 传入 `migrations: [src/migrations/*{.ts,.js}]`，
      `synchronize` 改为固定 `false`（含 dev 环境，`dev.yml` 里
      `${DB_SYNCHRONIZE:true}` 的默认值已改为 `${DB_SYNCHRONIZE:false}`）
- [x] 3.2 新增 `package.json` 脚本：`migration:generate`/`migration:run`/
      `migration:revert`（CLI 真实入口是 `node_modules/typeorm/cli.js`，
      用 `node --require ts-node/register` 加载；`-f ormconfig` 指向新增的
      `ormconfig.ts`）
- [x] 3.3 前置发现并解决：开发库 `op_sys_service_registry` 表结构落后于
      entity（缺 `scope`/`gateway_targets`/`install_status` 等 10 个字段，
      是 gateway routing + install lifecycle 两个功能落地后这台机器从未
      针对 MySQL 重新跑过 dev server 导致的，本机默认走 SQLite 零配置
      回退）。临时用进程环境变量连接 MySQL + `DB_SYNCHRONIZE=true` 跑了
      一次 `start:dev` 补齐字段（`.env` 事后已还原，无遗留改动），验证
      8 条种子数据完好无损，随后重新 `mysqldump` 导出 27 张表的 DDL，
      跟当前 entity 定义逐表核对列名完全一致。按 design.md Decision 6
      手写 baseline（`src/migrations/1732000000000-Baseline.ts`），
      `up()`/`down()` 用 `SET FOREIGN_KEY_CHECKS` 包裹处理
      `op_sys_article`↔`op_sys_article_version` 的循环外键依赖
- [x] 3.4 全新空库（`optimus_baseline_test`）跑 `migration:run`，验证
      建出全部 27 张表（+TypeORM 自身的 `migrations` 表）、列名与真实
      开发库逐表 diff 一致；`migration:revert` 验证可完整回滚到只剩
      `migrations` 表；重新 `migration:run` 验证可重复执行；随后
      `synchronize:false` 启动服务，`/api/health` 返回 200、
      `op_sys_service_registry` 查询/更新正常，跟以前"全新空库 +
      synchronize:false 启动崩溃"的原始故障形成对照。验证完成后测试库
      已删除
- [x] 3.5 全量单测跑绿：49 套件 500/500 通过，无回归
      （`test/utils/database-test.helper.ts` 是 E2E 专用工具，靠种子 SQL
      文件建表、本身已是 `synchronize:false`，不受这次默认值改动影响，
      无需调整）

## 4. order-service / partner-service / marketing-service 接入 migration

- [x] 4.1 三个服务的 `app.module.ts` 分别传入各自的 `migrations` 路径
      （`synchronize` 已经硬编码 `false`，不需要改这一项）。顺手修正了
      partner-service 里一条已经不成立的过期注释（原文说"迁进来的实体
      靠 optimus-api 侧已有的迁移脚本"，但 optimus-api baseline 明确排除
      了这批表，实际由 partner-service 自己的 baseline 覆盖）
- [x] 4.2 三个服务分别新增 `migration:generate`/`migration:run`/
      `migration:revert` 脚本（与 optimus-api 同样的 CLI 调用方式），
      各自新增 `ormconfig.ts`（仿照 optimus-api）
- [x] 4.3 **重要发现，范围比原计划更大**：三服务的 `app.module.ts` 从一
      开始就硬编码 `synchronize: false`（不是像 optimus-api 那样按环境
      变量驱动），意味着"临时开 DB_SYNCHRONIZE=true 跑一次 dev server"
      这条路径对三服务完全无效——实测确认跑了也不会同步。改用更可靠的
      方式：写临时脚本直接调用 TypeORM 的 `Connection.synchronize()` API
      （不经过 app.module.ts，也不是 CLI 的 `migration:generate`）对全新
      空库跑一次真实同步，拿到 TypeORM 自己生成的、类型正确映射的 DDL。
      核实发现真实缺口比调研时以为的更多：`op_biz_service_install`
      （三服务都缺）、`op_biz_partner_admin_log`、`op_biz_order_event`、
      `op_biz_order_fulfillment`、`op_biz_product` 在共享 MySQL 开发库
      （optimus）里完全不存在；`op_biz_task_completion_log`/
      `op_biz_partner_channel`/`op_biz_partner_hierarchy`/
      `op_biz_partner_profile`/`op_biz_activity`/`op_biz_appointment`/
      `op_biz_reward_claim_record` 已存在，逐列核对与当前 entity 完全一致
- [x] 4.4 探测过程中发现并修复一个真实 entity 缺陷：marketing-service 的
      `ActivityEntity` 同时用 `@Column({ unique: true })` 和类级
      `@Index([...], { unique: true })` 声明同一字段的唯一约束，TypeORM
      0.2.x 对二者合并不去重，对真实 MySQL 跑 synchronize 时报
      `Duplicate key name` 失败——此前从未暴露，因为这张表一直是从手写
      SQL 建的，从未真正跑过同步。已移除重复的类级 `@Index`
- [x] 4.5 三服务 baseline migration 已写入 `src/migrations/`：
      order-service `1733000000000-Baseline.ts`（5 张表，无外键，
      不需要处理依赖顺序）；partner-service `1733000000001-Baseline.ts`
      （7 张表，含 2 张真实缺口表）；marketing-service
      `1733000000002-Baseline.ts`（4 张表，含 1 张真实缺口表）
- [x] 4.6 三服务分别在全新空库上验证：`migration:run` 建出全部目标表
      （+TypeORM 自身 `migrations` 表）；`migration:revert` 完整回滚到只剩
      `migrations` 表；重新 `migration:run` 验证可重复执行；`synchronize:
      false` 启动服务全部成功（order-service/partner-service/
      marketing-service 均打印 "Nest application successfully started"）。
      验证完成后测试库全部已删除
- [x] 4.7 三服务全量单测跑绿：order-service 9 套件 38/38，partner-service
      14 套件 128/128，marketing-service 2 套件 30/30，均无回归

## 5. 历史 SQL 文件归档

- [x] 5.1 用 context-gatherer 全面盘点四服务 `db/` 目录共 35 个 SQL 文件的
      内容、引用情况、与 baseline 的覆盖关系；对两份"无法从内容判断执行
      状态"的文件（`order_service_permission_cleanup_20260912.sql`/
      `simple_json_migration_20260917.sql`）用真实开发库验证：前者
      `op_sys_role_menu` 表里 `platform:order:read` 仍存在（未执行）；
      后者两个受影响字段物理类型状态不一致（部分执行）——这两份判定为
      "存量数据迁移，跟 baseline 是两类操作"，不归档，留在原位
- [x] 5.2 已归档 27（optimus-api，含 seeds/ 1 份）+ 2（order-service）+
      3（partner-service）+ 1（marketing-service）= 33 份文件到
      `docs/history/db-migrations-legacy/`（按服务分子目录），新增
      `README.md` 说明归档原因、"不可重复执行"、三类例外（仍被 CI 读取/
      人工参考文档/执行状态不确定）及各自理由
- [x] 5.3 `service_ops_tables.sql` 保持不动，归档 README 里已注明原因
      （被 `scripts/check-perm-codes.mjs` 实际扫描读取，用于提取
      `perm_code` 做权限码合法性校验）
- [x] 5.4 `optimus-minimal.sql` 保持不动，已更新文件头注释说明 DDL/种子
      数据分别被 baseline migration/seed-definitions.ts 取代，本文件
      降级为人工参考文档，内容可能已有 drift，不作为事实来源
- [x] 5.5 三个孤儿文件（`seeds/complete_seed_data.sql`、
      `order_service_product_permission_seed.sql`、partner-service 与
      marketing-service 各一份 `service_install_table.sql`）内容已被新
      机制完全吸收、确认零代码引用，按"没用的文件需要归档"一并归档到
      对应服务子目录，不删除
- [x] 5.6 核实 `create-backup-table.sql`（位于
      `packages/optimus-api/src/system/database-backup/migrations/`，
      不在 `db/` 目录）：建表名 `sys_database_backup` 与真实 entity
      `op_sys_database_backup` 不一致，零代码引用，确认是从未生效的死
      代码——**已删除**（不归档：内容本身是错的表名，没有历史参考价值，
      跟"曾经正确执行过、现在被 baseline 取代"的其他归档文件性质不同）
- [x] 5.7（新增，超出原计划但顺带处理）扫描全仓库过程文件残留：删除了
      根目录 `ormlogs.log`（本机 TypeORM 运行日志）和 `.DS_Store`
      （macOS 系统文件，均已被 gitignore 忽略但留在工作目录无价值）；
      清空后的 `order-service/partner-service/marketing-service` 下
      `db/` 空目录已删除；修正了 `CLAUDE.md`（Quick Start 第4步改为
      `migration:run`，移除失效的 `doctor.sh` 引用、更新文档索引）和
      `partner-service/points-engine/README.md`（表结构来源指向改为
      baseline migration + 归档路径）里指向已归档文件的过期引用；
      四服务全量单测与 `check-perm-codes.mjs` 均验证无回归
- [x] 5.8（新增）意外发现 `scripts/doctor.sh`（`pnpm doctor`）内部引用
      的 `docker-compose.local.yml` 不存在（仓库现在是
      `docker-compose.dev.yml`），且整体逻辑（硬编码密码 `123456`、导入
      `optimus-minimal.sql`）跟现状全面脱节，是已经失效的死代码脚本，
      修复它等于重新拿 bash 包一层 `CLAUDE.md` 已经写好的内容。用户确认
      后**已删除** `scripts/doctor.sh`、移除 `package.json` 里的 `doctor`
      命令、清理 `CLAUDE.md` 里对它的全部引用。顺带发现并修正了
      `packages/optimus-next/src/app/docs/installation/page.tsx`（面向
      真实用户的产品安装文档页）里同样过时的"Manual Database
      Initialization"整段说明（`npm run doctor`/不存在的
      `docker-compose.local.yml`/已降级的 `optimus-minimal.sql`/不存在的
      `seeds/test-data.sql`），改为 `pnpm docker:dev` + 四服务
      `migration:run`

## 6. CI 检查：entity 变更必须配套 migration

方案选型过程（2026-09-22）：曾评估三条路线——A. 只数 entity/migration
文件数量（零依赖但精度低，"新增了 migration 文件但内容驴唇不对马嘴"拦不
住）；B. 真连 MySQL 跑 `schema:log` 做语义级 diff（精度高，业界主流框架
Django/`makemigrations --check`、Prisma shadow database 的实际做法都是
连库/影子库这条路，TypeORM 官方在 typeorm/typeorm#3430 也明确过"不连库
不可能算 diff"）；C. 正则解析 migration 文本猜列名（精度介于 A/B 之间，
但相当于自己实现一个 TypeORM 都做不到的能力的残缺版，维护成本不划算，
放弃）。最终采用**分层**方案：A 作为零成本兜底、对全部 PR 都跑；B 作为
语义级精确校验，但只在对应服务的 entity/migrations 路径被改动时才触发
（`paths` 过滤 + 按服务矩阵收窄），不让不碰 entity 的 PR 承担数据库容器
成本。SQLite 不能替代 MySQL 做检测——本仓库已有先例（`ActivityEntity`
唯一索引在 MySQL 报错但 SQLite 不报错，见第4组任务 4.4），类型系统的
真实差异会让检测结果失真。

- [x] 6.1 新增检查脚本 `scripts/check-migration-coverage.mjs`（第一层，
      零依赖 diff 检查：某服务 `*.entity.ts` 有改动，要求同批 diff 里
      该服务 `src/migrations/` 下有新增文件；支持 `migration-check-allow:`
      单文件豁免注释）
- [x] 6.2 接入 `.github/workflows/migration-check.yml`（参考现有
      `perm-codes.yml`/`sdk-usage.yml` 的接入方式）：`file-check` job
      跑第一层，对全部 PR 生效；`detect-changed-services` + `schema-check`
      两个 job 实现第二层——只在检测到某服务 entity/migrations 路径被
      改动时才生成对应矩阵项，起真实 MySQL 8.0 service container，
      `migration:run` 建表后跑 TypeORM `schema:log`，用真实环境验证过的
      判断字符串（`"Schema synchronization will execute following sql
      queries"` 出现即判定为有未覆盖的 entity 改动）
- [x] 6.3 用真实改动验证两层检查都能拦住漏配 migration：在临时分支给
      `order-service` 的 `OrderEntity` 故意加一个字段不配 migration——
      第一层 `check-migration-coverage.mjs` 正确报错退出码 1；第二层用
      本机真实 MySQL（`morphixai-cms-db-1.orb.local`）跑 baseline
      migration 建表后执行 `schema:log`，精确输出
      `ALTER TABLE \`op_biz_order\` ADD \`test_drift_field\` varchar(50)
      NULL;`，证明能定位到具体缺失的列。验证完成后已撤销这次故意改动
      （临时分支已删除，测试用的临时数据库已清理）

## 7. 文档更新

- [x] 7.1 `CLAUDE.md` Quick Start 补充"全新拉库后需要先跑 migration"
      这一步骤（第4组任务 4.7 已顺带完成：Quick Start 第4步已是四条
      `migration:run` 命令；"Key Files" 一节也已指向
      `openspec/changes/archive/2026-09-25-database-migration-mechanism/` 说明 migration
      目录位置）
- [x] 7.2 `CLAUDE.md`/`docs/PORT_ALLOCATION.md` 等提到 `synchronize` 的
      地方同步更新（2026-09-22 核实）：`docs/PORT_ALLOCATION.md` 内容与
      `synchronize` 无关，无需改动；`CLAUDE.md` 现有措辞已是
      `DB_SYNCHRONIZE=false（永远不要设 true）`，没有残留的旧表述，
      本项无需改动
- [x] 7.3 TASKS.md 记录本次变更，关闭"MySQL 生产环境全新空库启动失败"
      这条既有待处理问题的记录（指向本变更作为最终解决方案）
- [x] 7.4 四个服务各自的 README（如果任务中新建了）或包内说明补充
      migration 命令的使用方式（2026-09-22 核实）：order-service/
      partner-service/marketing-service 三个包目前均无独立 README（这是
      TASKS.md 已记录的既有缺口，不是本次变更新建的文件，本项不适用）；
      四服务 `package.json` 均已有 `migration:generate`/`migration:run`/
      `migration:revert` 脚本本身即是可发现的使用方式

## 8. 端到端验收

- [x] 8.1 在隔离的全新 MySQL 临时库中，四个服务全部从空库通过
      `migration:run` 建表，走完整业务闭环验证（复用现有
      `verify-closed-loop.mjs` 系列脚本）。验收发现三份 L2 baseline 对共享的
      `op_biz_service_install` 无条件建表，第二个服务必然失败；已改为
      `CREATE TABLE IF NOT EXISTS`，从空库重跑四份 migration 成功；四服务
      `schema:log` 均无差异。随后以 `synchronize:false` 启动 API + 三项 L2，
      真实 setup/登录、服务目录、Gateway Public/Admin/Internal 与浏览器 iframe
      闭环全部通过。临时库 `optimus_port_e2e_20260923` 已删除。
- [x] 8.2 确认 `check:perm-sync`/`check:perm-codes`/`check:sdk-usage`
      全部通过
- [x] 8.3 四服务全量单测 + 新增的 migration 一致性 CI 检查全部通过
