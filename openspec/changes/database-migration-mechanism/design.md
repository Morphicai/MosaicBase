
本变更来自对36个 `db/*.sql` 文件的盘点和一次真实的生产环境故障复现（全新
MySQL 空库 + `synchronize:false` 时应用启动阶段直接崩溃）。表结构长期依赖
`synchronize` 自动同步或人工执行裸 SQL 这两条路径，都没有版本追踪。种子
*数据*已经在 `onboarding-seed-abstraction` 里 TypeORM 化，但该 spec 明确
排除了表结构（DDL），这次要把这一半补上。

## Goals / Non-Goals

**Goals:**

- 四个服务（optimus-api/order-service/partner-service/marketing-service）
  各自拥有独立的、版本化的、可重复执行的 migration 机制，互不干扰。
- `synchronize` 全部收紧为 `false`，表结构变更只能经 migration 完成。
- 首次迁移（baseline）真实还原现有4份仍在用的 DDL，三引擎（MySQL/
  PostgreSQL/SQLite）下都能从全新空库跑到与当前 `synchronize:true` 效果
  一致的表结构。
- 消除"表不存在时应用启动崩溃"这一类故障——给同类生命周期钩子补防御。
- 本地/CI/生产三种场景下，迁移的执行方式是同一套命令，不因环境分叉。

**Non-Goals:**

- 不做跨服务的集中迁移管理工具或统一迁移目录——用户已明确要求四服务各自
  管理自己的迁移，不做统一编排。
- 不处理"迁移执行失败后自动回滚整个部署"这类发布流程问题，只提供
  `migration:revert` 命令本身，不做自动化触发。
- 不迁移三方（外包）服务的数据库——三方服务本来就要求独立数据库实例，
  且当前没有真实三方服务接入，不为不存在的场景设计。
- 不改变 `onboarding-seed-abstraction` 已完成的种子数据写入机制
  （`SeedRunnerService`）——两者职责边界清晰：migration 管表结构，
  seed runner 管数据行，互不覆盖对方职责。

## Decisions

### 1. 用 TypeORM 官方 migration 机制，不用第三方工具

TypeORM 0.2.x 自带 `MigrationInterface`（`up(queryRunner)`/
`down(queryRunner)`）和 CLI（`typeorm migration:generate`/`migration:run`/
`migration:revert`），三引擎驱动都支持。

备选方案是引入独立的迁移工具（Flyway/Liquibase/db-migrate），优点是与
ORM 解耦、社区更通用；缺点是要多学一套 DSL，且与 TypeORM entity 变更
脱节——改了 entity 字段还要手写对应的迁移 SQL，容易出现"entity 和迁移
文件不同步"的新漂移源，这正是当前问题的翻版。TypeORM 自带的
`migration:generate` 能对比 entity 与当前 schema 自动生成 diff，直接
复用现有 entity 定义作为唯一事实源，不采用外部工具。

### 2. 迁移目录位置：各服务 `src/migrations/`，不是 `db/`

`db/` 目录现在混着 DDL 参考文件、历史一次性迁移脚本、种子相关文档，语义
已经很杂。新的 migration 文件放在各服务 `src/migrations/`（跟 entity 同层，
被 `tsc`/`ts-node` 一起处理，不需要额外的构建步骤把它们复制到 dist）：

```
packages/optimus-api/src/migrations/1732000000000-Baseline.ts
packages/order-service/src/migrations/1732000000001-Baseline.ts
packages/partner-service/src/migrations/1732000000002-Baseline.ts
packages/marketing-service/src/migrations/1732000000003-Baseline.ts
```

`db/` 目录保留作为历史参考（现有4份仍在用的文件继续留在原位，不强制搬迁，
避免破坏 CI 对 `service_ops_tables.sql` 的解析依赖，见 Decision 6），但新
增的表结构变更从此只通过 `src/migrations/` 下的文件进行，不再新增 `db/*.sql`。

### 3. 执行时机：显式命令，不在应用启动时自动跑

`TypeOrmModuleOptions.migrationsRun` 可以设为 `true` 让应用启动时自动执行
未跑过的迁移，但这会把"迁移"和"启动"耦合在一起——生产环境一次容器重启
可能意外触发一次结构变更，这正是要避免的"自动、不可控"模式。

采用显式命令 `pnpm migration:run`，作为部署流程的独立步骤（before 应用
启动），不设置 `migrationsRun: true`。开发者本机全新拉库后，需要先跑一次
`pnpm migration:run` 才能启动服务——这是本次变更对开发者日常操作的实际
影响，需要同步更新 `CLAUDE.md` 的 Quick Start。

备选方案是保留 `migrationsRun: true` 只在生产环境启用，兼顾开发便利与
生产可控。不采用：这会让 dev/prod 的迁移触发方式不一致，本地测出来"能
启动"不能代表生产一致的行为——这正是 `synchronize:true`/`false` 双轨制
踩过的坑，不应该在 migration 层面重演。

### 4. `createDatabaseConfig()` 新增 `migrations` 传参，各服务显式传入自己的路径

```typescript
export interface DatabaseConfigOptions {
    // ...现有字段不变...
    /** 该服务的 migration 文件所在目录，各服务必须显式传入自己的路径，
     * 工厂不做任何跨服务假设——与 entities 字段的现有设计原则一致。*/
    migrations?: TypeOrmModuleOptions["migrations"];
}
```

三个 builder（mysql/postgresql/sqlite）都在返回对象里新增 `migrations:
options.migrations`。SQLite 分支尽管 `synchronize` 固定为 `true`
（Decision 5 会讨论 SQLite 是否要一并收紧），仍然传递 `migrations` 字段，
保持接口一致，即使当前不生效。

各服务 `app.module.ts` 显式传入：

```typescript
createDatabaseConfig({
    entities: [`${__dirname}/**/*.entity{.ts,.js}`],
    migrations: [`${__dirname}/migrations/*{.ts,.js}`],
    synchronize: false,
    // ...
});
```

### 5. SQLite 分支：保留 `synchronize:true`，不纳入 migration 强制范围

SQLite 场景（本机零配置回退、CI 单测的内存库）本质是一次性文件库/内存库，
每次都是全新状态，`synchronize:true` 在这个场景下没有"破坏已有数据"的风险
（没有"已有数据"这个概念）。`database-config.sqlite.ts` 现有头注释已经把
这一点写清楚："SQLite 场景本身就是一次性文件库/内存库，不存在'是否要自动
同步'的选择余地"。

本次变更不改这一条：SQLite 分支继续固定 `synchronize:true`，migration
机制只对 mysql/postgresql 分支生效且是强制的。这不是"给 SQLite 留后门"，
是判据本身不适用于一次性库——判据是"是否有需要保护的既有数据结构"，SQLite
场景下天然没有。

### 6. Baseline migration 覆盖范围：手写，内容来自 `optimus-minimal.sql`（方向调整，见下）

**原计划（已否决）**：用 `typeorm migration:generate` 对着空库生成 diff，
天然得到"从空库到当前 entity 定义"的完整 DDL，不需要手工翻译现有文件。

**实施时发现该方案不成立**：`migration:generate`（TypeORM 0.2.45 实测）
对着全新空库生成时，产出的 `up()` 方法是先 `CREATE TABLE` 全部27张表，
紧接着又 `DROP TABLE` 同样的27张——净效果等价于空操作，完全不可用。
这不是本项目环境的偶然问题：搜索确认这是 TypeORM 长期存在的已知缺陷
（GitHub issue #3280 "会不断 drop 和 add 同样的索引"、issue #9394
"升级到 0.3 后，entity 完全没改，第二次生成仍对每张表产生 diff"），
0.2.x 和 0.3.x 都受影响，升级版本号不能解决。

也评估过升级到 TypeORM 0.3.x 规避（方案 C）：确认成本过大且治不了根本
问题——0.3.x 废弃 `ormconfig` 字符串目录写法，改用 `DataSource` 类显式
引用 entities/migrations，四个服务的 `app.module.ts` 和
`@optimus/database-config` 整套连接配置组装方式都要重写，这已经超出
本变更范围；且上述 issue #9394 证实 0.3.x 同样有"无意义 diff"问题，
升级不能换来预期的收益。

**改为方案 A：手写 baseline，内容来自 `optimus-minimal.sql`**。这不是
权宜之计——给一个从未有过 migration 历史、已经在运行的项目补建第一条
migration，业内通用做法就是手写或从现有真实 DDL 转换而来，因为自动 diff
工具设计的场景是"两个已知状态间的增量变化"，不是"从无到有的全量建立"，
这正是当前场景的边界情况。`optimus-minimal.sql` 是唯一已验证、真实建过
表的 DDL 来源，可信度高于自动生成的、已知有缺陷的 diff 结果。

具体做法：optimus-api 当前只有27个 entity 文件（`find src -name
"*.entity.ts" | wc -l`），对应27张表——比 `optimus-minimal.sql` 里的
34张少7张（`op_biz_activity`/`op_biz_appointment`/`op_biz_order`/
`op_biz_partner_*`/`op_biz_reward_claim_record`/`op_biz_task_completion_log`
等，均已确认是拆分到 order-service/partner-service/marketing-service 后
遗留在共享库里的历史表，entity 已不在 optimus-api 源码中，不属于这次
baseline 的覆盖范围）。从 `optimus-minimal.sql` 摘取这27张表对应的 DDL
作为基础，逐一核对是否与当前 entity 定义一致（重点核对 `optimus-minimal.sql`
定稿之后发生的改造，如 `json`→`simple-json`、自增主键类型从
`bigint`→兼容 SQLite 的写法），有差异按当前 entity 状态为准手工修正。

已执行完毕的约25份日期后缀历史文件（如
`perm_three_segment_20260906.sql`）本次移到
`docs/history/db-migrations-legacy/`，标注"历史记录，已被 baseline
migration 吸收，不可重复执行"——这是纯归档操作，不影响 baseline 生成
（baseline 只看 entity 当前状态，不关心历史文件内容）。

`service_ops_tables.sql` 因为被 CI（`scripts/check-perm-codes.mjs`）解析
提取权限码，**继续留在 `db/` 目录不移动**——这个文件的用途已经从"建表脚本"
转变为"CI 静态数据源"，两者角色不同，不能因为引入 migration 就连带处理，
这超出本次变更范围（CI 脚本改为读取别的数据源是另一个独立问题）。

**实施时的前置发现**：准备导出真实开发库 DDL 作为 baseline 数据源时，发现
`op_sys_service_registry` 表结构落后于 entity 定义——缺少
`scope`/`gateway_targets`/`gateway_config_version`/`gateway_config_revision`/
`gateway_config_previous`/`install_status`/`install_fingerprint`/
`installed_at`/`install_failed_at`/`install_error` 共 10 个字段。根因是这
台机器的本机开发默认走 SQLite 零配置回退（见 `packages/optimus-api/.env`
头部注释），MySQL 容器只保留旧数据、没人再连它跑过 `synchronize:true`，
而这 10 个字段是"Gateway Scope Routing"和"Observed_Install_State"两个功能
（分别对应 commit `f88c655`/`366400c`）落地时新增的，落地之后没有一次真实
针对 MySQL 的 dev server 启动去触发同步。处理方式：临时用进程环境变量
（不写入 `.env`，避免遗留状态）连接 MySQL 并设 `DB_SYNCHRONIZE=true` 跑一次
`pnpm start:dev`，验证既有 8 条种子数据完好后，重新 `mysqldump` 导出，这才
是最终 baseline 的数据来源。这个发现印证了 Decision 6 的判断本身：真实数据
库当前状态也需要先核实"是否真的跟 entity 一致"，不能假设"能自动同步的库
=已经同步好的库"。

**第4组实施时的进一步发现**：给 order-service/partner-service/
marketing-service 接入时，"临时开 `DB_SYNCHRONIZE=true` 跑一次 dev
server"这条路径（optimus-api 用过的方式）对这三个服务完全失效——它们的
`app.module.ts` 从项目建立起就硬编码 `synchronize: false`（不像
optimus-api 那样按环境变量驱动），环境变量对它们不起作用。改用更直接可靠
的方式：写一次性脚本直接调用 TypeORM 的 `Connection.synchronize()` API
（不经过应用的 `app.module.ts`，也不是 CLI 的 `migration:generate`——后者
仍然是 Decision 6 里确认过的已知缺陷路径）对全新空库跑一次真实同步，取得
的 DDL 既避开了 `migration:generate` 的 diff 缺陷，也比手工翻译 entity
字段更不容易出错。

核实后发现的真实缺口比最初调研范围更大：`op_biz_service_install`（三服务
都缺，装机协议的最小实现表）、`op_biz_partner_admin_log`、
`op_biz_order_event`、`op_biz_order_fulfillment`、`op_biz_product` 在共享
MySQL 开发库里完全不存在，此前的调研只发现了 partner-service 的两张（低估
了范围，因为当时没有实际验证 `op_biz_service_install` 这张三服务通用的
表）。

这次探测还意外发现一个真实 entity 缺陷：marketing-service 的
`ActivityEntity` 同时用 `@Column({ unique: true })` 和类级
`@Index(["activityCode"], { unique: true })` 声明同一个字段的唯一约束，
TypeORM 0.2.x 对二者的合并逻辑不去重，导致对真实 MySQL 跑 synchronize 时
报 `Duplicate key name` 而失败。这个 bug 此前从未暴露，因为
`op_biz_activity` 表一直是从历史手写 SQL 建的，从未真正让 TypeORM 同步过
——这也从另一个角度印证了"迁移机制补上之前，entity 定义和真实数据库结构
之间的一致性根本没有被验证过"这一判断本身的必要性。已在实施时移除重复的
类级 `@Index` 声明（`@Column` 上的 `unique: true` 已经足够）。

### 7. `onApplicationBootstrap()` 类的生命周期钩子补充防御性容错

`ServiceRegistryService.onApplicationBootstrap()` 当前对
`this.repo.findOne(...)` 无 try/catch，表不存在时整个应用启动崩溃。修复：

```typescript
async onApplicationBootstrap(): Promise<void> {
    try {
        await this.ensureBuiltinSubappsRegistered();
    } catch (error) {
        this.logger.error(
            "ensureBuiltinSubappsRegistered() 失败，可能是迁移尚未执行" +
            "（op_sys_service_registry 表不存在）。应用将继续启动，" +
            "但内置服务菜单在迁移执行前不会出现。",
            error,
        );
    }
}
```

这不是"假装问题不存在"——迁移机制落地后，这张表应该永远存在（迁移是
启动前置步骤），这个 try/catch 是最后一道防线，防止任何未来的疏漏（比如
有人忘了跑迁移）导致应用完全无法启动，而是退化成"能启动但功能不全，日志
里有明确报错"，这是更容易排查、影响面更小的失败模式。

需要排查的同类钩子（不止这一个，任务阶段要逐一确认）：
`ServiceManifestService`、`ServiceProbeService` 是否有类似的
`OnApplicationBootstrap`/`@Interval` 实现且缺少防御。

### 8. CI 新增检查：entity 列变更必须有配套 migration

具体实现：新增一条脚本（类似现有 `check-perm-codes.mjs` 的风格），对比 PR
diff 里 `*.entity.ts` 的列定义变更（新增/删除/改类型的 `@Column`）与同一次
提交里 `src/migrations/` 新增的文件数量——entity 列有变更但没有新 migration
文件时，CI 失败并给出明确提示。

这条检查本次只做**存在性检查**（有没有新增 migration 文件），不做**内容
校验**（migration 内容是否真的对应 entity 的变更）——后者需要真的跑一遍
`migration:generate` 并 diff 结果，对 CI 环境要求更高（需要真实数据库），
留作后续加固项，不在本次范围内。

## Risks / Open Questions

- **风险：baseline migration 在四个服务的现有生产数据库（如果已有真实数据）
  上执行会怎样？** 当前判断是四个服务目前都没有真实生产数据（架构讨论阶段
  多次确认"没有实质性部署"），baseline 迁移的执行对象是全新空库。如果
  实施时发现某个环境已有数据，需要先专门评估 baseline migration 对已有
  数据的兼容性（TypeORM 的 `migration:generate` diff 出的 baseline 是
  "从空库到当前状态"，对已有部分数据的库直接跑可能报错——需要实施前
  确认目标库是否真的是空的）。
- **待确认：CLI 命令要不要包装成 `pnpm` 脚本还是要求直接用 `typeorm-cli`？**
  倾向包装成 `pnpm migration:generate`/`migration:run`/`migration:revert`
  三个脚本（更符合仓库现有的 `pnpm <verb>` 命令风格），具体 CLI 参数留给
  tasks 阶段确定。
- **待确认：`optimus-api` 的 dev 环境从 `synchronize:true` 切到
  `migration:run` 显式命令后，是否需要在 `pnpm dev:all` 里自动检测"是否
  已跑过迁移"并提示，而不是让开发者自己记得跑？** 这是开发体验问题，不
  是正确性问题，建议留到 tasks 阶段视实施情况决定，不阻塞本次变更的核心
  目标。
