# Implementation Plan: onboarding-seed-abstraction

## Overview

按 design.md Architecture 决策 4 描述的依赖顺序组织：先落地
`Seed_Definition`（纯数据，无外部依赖）→ `SeedRunnerService`（消费
`Seed_Definition`）→ `ensureDatabaseInfoTable()`（独立建表步骤）→
`getInstallationState()` 判定单点化（三处调用方收敛到同一实现）→
`SetupService.initializeSystem()` 的事务收归改造（单一 `queryRunner`，
把上述组件串成 fail-fast 流程）→ 三条 Correctness Properties 的属性测试
→ 三引擎集成测试 → `optimus-ui` fixture 同步方案。每一步都能独立验证，
不要求一次性全部完成才能看到进展。

> **当前基线（2026-09-24）**：下方最初转换阶段的 9 表/94 行数字保留为历史实施记录，
> 不再是当前验收基线。当前 `SEED_DEFINITIONS` 是 10 张通用系统表、128 行；关联 ID
> 不能硬编码的 Auth baseline 由同一 SeedRunner 事务中的 TypeORM helper 写入。当前
> 版本与精确行数以 `seed-definitions.ts` 和其直接测试为准。

## Tasks

- [x] 1. 新增 Seed_Definition：`seed-definitions.ts` 纯数据模块
  - [x] 1.1 创建 `packages/optimus-api/src/shared/database/seed-definitions.ts`，
        定义 `SeedTableDefinition<T>` 接口（`table`/`uniqueBy`/`rows`）
        并导出 `roleSeed`（3 行）、`documentSeed`（15 行）、
        `documentPermSeed`（27 行）、`roleMenuSeed`（23 行）、
        `categorySeed`（3 行）、`articleSeed`（1 行）、
        `articleVersionSeed`（1 行）、`dictionaryCollectionSeed`（3 行）、
        `dictionarySeed`（18 行）共 9 个常量，字段值逐行对应
        `packages/optimus-api/db/optimus-minimal.sql` 第 102-939 行的现状
        数据（角色名称、权限码字符串、内置分类的 `code`/`name` 等业务含义
        不允许改变）；本文件**不 import 任何 `@nestjs/*`/`typeorm` 符号**
        （Architecture 决策 1，为任务 8 的 `optimus-ui` 消费方案铺路）
    - _Requirements: 1.1, 1.2_
  - [x] 1.2 按依赖顺序（`documentSeed` 先于 `documentPermSeed`；
        `articleSeed` 先于 `articleVersionSeed`；`dictionaryCollectionSeed`
        先于 `dictionarySeed`）导出 `SEED_DEFINITIONS: SeedTableDefinition[]`
        数组，顺序为 `roleSeed, documentSeed, documentPermSeed,
        roleMenuSeed, categorySeed, articleSeed, articleVersionSeed,
        dictionaryCollectionSeed, dictionarySeed`
    - _Requirements: 1.1_
  - [x]* 1.3 编写 `seed-definitions.spec.ts` 单元测试：逐表核对
        当前 `rows.length`（3/15/27/72/3/1/1/0/0/6，总计 128 行）与基线一致，
        并锁定当前 bootstrap revision；Auth 关联拓扑由独立 TypeORM 测试覆盖
        （对应 Requirement 1.2 的静态回归验证，example-based，不需要属性
        测试——数据是固定常量，不是随机输入）
    - _Requirements: 1.2_

- [x] 2. 实现 SeedRunnerService：种子数据写入组件
  - [x] 2.1 创建 `packages/optimus-api/src/shared/database/seed-runner.service.ts`，
        实现 `SeedRunnerService.run(queryRunner: QueryRunner): Promise<void>`：
        按 `SEED_DEFINITIONS` 顺序遍历调用 `runTable()`；`runTable()` 对
        每条 `row` 用 `uniqueBy` 字段构造 `WHERE` 条件，通过
        `queryRunner.manager.createQueryBuilder().select("1").from(table,
        "t").where(whereClause).getExists()` 判断记录是否已存在——三引擎
        写法完全一致，不使用任何 `upsert()`/`orIgnore()`/`ON CONFLICT`
        引擎专属语法（Architecture 决策 2）；已存在则 `continue`（跳过，
        Requirement 1.3），不存在则 `queryRunner.manager.insert(table, row)`
    - _Requirements: 1.1, 1.3_
  - [x] 2.2 `runTable()` 的写入 `catch` 块包装错误为
        `` `种子数据写入失败：表 ${table}，记录 ${JSON.stringify(row)}，
        原因：${error.message}` ``，立即向上抛出，不吞掉、不继续处理该表
        剩余记录或后续表（Requirement 3.1/3.3）——这是与现状
        `executeSeedData()`"`logger.warn` 后继续"行为的核心区别点
    - _Requirements: 3.1, 3.3_
  - [x] 2.3 在 `packages/optimus-api/src/shared/database/database-initializer.module.ts`
        的 `providers`/`exports` 里注册 `SeedRunnerService`，使其可被
        `SetupService` 注入（不改变 `DatabaseInitializerModule` 现有导出
        的其它成员）
    - _Requirements: 1.1_
  - [x] 2.4 新增 `packages/optimus-api` 的 `devDependencies`：
        `fast-check`（版本对齐 `packages/database-config/package.json`
        里已使用的 `^4.10.1`），供任务 6 的属性测试使用
    - _Requirements: 1.4_
  - [ ]* 2.5 编写 `seed-runner.service.spec.ts` 单元测试（用内存 SQLite，
        `better-sqlite3` + `synchronize: true`，同
        `category.sqlite-integration.spec.ts` 的模式）：验证全部
        `SEED_DEFINITIONS` 一次性写入后各表行数与 `rows` 数组长度一致
        （当前通用基线 128 行）；字段值逐一核对（Requirement 1.2 的回归验证）；
        单条记录写入失败时验证抛出的错误消息包含表名与记录内容
        （Requirement 3.3）
    - _Requirements: 1.2, 1.4, 3.1, 3.3_

- [x] 3. 独立建表步骤：`ensureDatabaseInfoTable()`
  - [x] 3.1 在 `database-initializer.service.ts` 内新增
        `ensureDatabaseInfoTable(queryRunner: QueryRunner): Promise<void>`
        方法，用 `queryRunner.hasTable("op_sys_database_info")` 前置判断
        （已存在则直接返回），不存在则调用
        `queryRunner.createTable(new Table({...}), true)` 建表，列定义
        对齐现状 `op_sys_database_info` 字段（`id`/`schema_version`/
        `seed_version`/`environment`（唯一）/`initialized_at`/
        `last_updated_at`/`node_env`/`app_version`/
        `initialization_source`/`metadata`），`metadata` 列类型用
        `"simple-json"`（Architecture 决策 3，不用 MySQL 原生 `json` 类型）
    - _Requirements: 2.2_
  - [x] 3.2 删除现状被注释掉的 `createDatabaseInfoTable()` 私有方法及其
        调用的 `getDbFilePath("db/schema/op_sys_database_info.sql")`
        路径依赖，改为在 `initializeDatabase()`/后续任务 5 改造后的调用点
        显式调用 `ensureDatabaseInfoTable()`（不再隐式依赖种子文件里的
        内嵌 `CREATE TABLE` 语句）
    - _Requirements: 2.2_
  - [ ]* 3.3 编写 `ensureDatabaseInfoTable()` 单元测试（内存 SQLite）：
        首次调用建表成功、`hasTable()` 返回 `true`；第二次调用不抛错
        （幂等）；建表后的列结构（字段名、可空性、`environment` 唯一性）
        符合预期
    - _Requirements: 2.2_

- [x] 4. 初始化判定单点化：`getInstallationState()`
  - [x] 4.1 在 `database-initializer.service.ts` 内新增
        `getInstallationState(connection: Connection, environment:
        string): Promise<DatabaseInfo | null>` 方法：创建独立
        `queryRunner`，先 `hasTable("op_sys_database_info")`（不存在返回
        `null`），存在则用 `createQueryBuilder().select("*").from(...)
        .where("info.environment = :environment", { environment })
        .getRawOne()` 查询当前环境记录，`finally` 块无条件
        `queryRunner.release()`（对齐现状 `getDatabaseInitializationStatus()`
        注释里强调的连接池泄漏教训）
    - _Requirements: 2.1_
  - [x] 4.2 用 `information_schema.tables`（MySQL 专属）判断表存在性的三处
        现状实现改为调用 `getInstallationState()`：
        `shouldInitializeDatabase()` 内的第 3 步判断、
        `getDatabaseInitializationStatus()` 整个方法体、
        `SetupService.checkInitializationStatus()`——三处方法签名与返回值
        类型（`DatabaseInfo | null`）保持不变，只替换内部实现，避免影响
        `InitializationGuard`/`BackupSchedulerService` 两个现有调用方的
        缓存机制与 403 行为
    - _Requirements: 2.1, 2.3_
  - [ ]* 4.3 编写 `getInstallationState()` 单元测试（内存 SQLite）：
        `op_sys_database_info` 表不存在时返回 `null`；表存在但无当前环境
        记录时返回 `null`；表存在且有当前环境记录时返回该记录；插入其它
        表（如 `op_sys_role`）任意脏数据不影响上述三种返回结果
        （Property 2 的 example-based 前置验证，属性测试见任务 6.2）
    - _Requirements: 2.1_

- [x] 5. `SetupService.initializeSystem()` 事务收归：单一 `queryRunner` + fail-fast
  - [x] 5.1 改造 `DatabaseInitializerService.initializeDatabase()`：不再
        自己 `createQueryRunner()`/`startTransaction()`/
        `commitTransaction()`/`rollbackTransaction()`/`release()`，改为
        接收调用方传入的 `queryRunner` 参数，方法体内依次调用
        `ensureDatabaseInfoTable(queryRunner)` → `SeedRunnerService.run(
        queryRunner)`，不再调用现状的 `executeSeedData()`/
        `recordInitializationInfo()`（这两步的职责被拆分到本任务 5.2 与
        任务 4，事务边界统一收归给调用方——对应 Architecture 决策 4）
    - _Requirements: 3.2_
  - [x] 5.2 将 `SetupService.createAdminUser()`/`setSystemInfo()` 里的
        原生 MySQL 专属 SQL（`INSERT ... ON DUPLICATE KEY`、
        `JSON_SET()`、`NOW()`）改写为 `queryRunner.manager` API 调用
        （`manager.findOne()`/`manager.insert()`/`manager.update()` 等），
        `setSystemInfo()` 更新 `metadata` 字段时改为先读出现有 JSON、在
        应用层 `JSON.parse`/合并字段/`JSON.stringify` 后整体写回，不依赖
        MySQL 的 `JSON_SET()` 函数
    - _Requirements: 1.1, 3.2_
  - [x] 5.3 重写 `SetupService.initializeSystem()`：单个
        `queryRunner.startTransaction()` 包裹全流程，依次调用
        `databaseInitializer.initializeDatabase(queryRunner)` →
        `createAdminUser(queryRunner, dto)` → `setSystemInfo(queryRunner,
        dto, userId)` → `recordInitializationInfo(queryRunner)`（现状的
        `recordInitializationInfo()` 同样改为 `queryRunner.manager` API，
        写入 `op_sys_database_info` 记录）；任一步骤抛错则
        `catch` 块统一 `rollbackTransaction()` 后抛出
        `BadRequestException`，消息包含失败步骤名称与具体原因（不再是
        `no such savepoint` 这类误导性错误，Requirement 3.3）；全部成功
        则 `commitTransaction()` + `initializationGuard.clearCache()`
        （现状已有逻辑保留）
    - _Requirements: 3.1, 3.2, 3.3, 3.4_
  - [ ]* 5.4 编写/更新 `setup.service.spec.ts` 单元测试：验证成功路径
        （建表→种子→管理员→系统信息全部成功→commit→清缓存，用单个 mock
        `queryRunner` 断言 `startTransaction`/`commitTransaction` 各调用
        一次）；验证失败路径（`createAdminUser`/`setSystemInfo`/
        `recordInitializationInfo` 任一步骤 mock 抛错→
        `rollbackTransaction` 调用一次、`commitTransaction` 不被调用→
        抛出 `BadRequestException`，消息包含具体原因）
    - _Requirements: 3.1, 3.2, 3.3_

- [x] 6. Checkpoint - 确保任务 1-5 单元测试全部通过
  - Ensure all tests pass, ask the user if questions arise.
  - 已验证：`pnpm jest --config jest.unit.config.js`（optimus-api 全量）31 个
    套件 / 390 个测试全绿。过程中用真实内存 SQLite 连接复现并修复了两个
    真实 bug（不是测试代码的问题，是 7.1/7.2 属性测试暴露出的生产代码缺陷）：
    1. `ensureDatabaseInfoTable()` 的 `id`/`metadata` 两列类型选择在
       `queryRunner.createTable()` 路径下不成立——`type: "bigint"` 在
       SQLite 建表阶段触发 `AUTOINCREMENT is only allowed on an INTEGER
       PRIMARY KEY`；`type: "simple-json"` 是仅对 entity 装饰器列生效的
       TypeORM 便利类型，走 `Table`/`TableColumn` 裸建表时会被
       `createFullType()` 原样拼进 DDL，字符串中的短横线被 SQLite 解析成
       减法运算符，报 `near "-": syntax error`。修正：`id` 改用
       `"integer"`，`metadata` 改用 `"text"`（详见该方法代码内注释）。
    2. `op_sys_article.current_version_id`/`published_version_id` 与
       `op_sys_article_version.article_id` 构成循环外键引用——现状生产
       MySQL 的原始 DDL 从未声明这两处外键约束，但 SQLite 分支下
       `synchronize: true` 由 entity 的 `@ManyToOne`/`@JoinColumn` 关联
       自动生成真实外键约束，且 `BetterSqlite3Driver` 连接时固定执行
       `PRAGMA foreign_keys = ON`，导致任意插入顺序都会撞上
       `FOREIGN KEY constraint failed`。这是 Requirement 1.4 要求的
       "三引擎行为一致"下必须处理的跨引擎新增差异。修正：给
       `SeedTableDefinition` 新增 `deferredFields` 字段，`SeedRunnerService.run()`
       改为两阶段——阶段一全部插入（`deferredFields` 声明的列先写
       `null`），阶段二对声明了 `deferredFields` 的表统一 `UPDATE` 补写
       真实值（只在当前值为 `null` 时更新，保持幂等）；`articleSeed`
       声明 `deferredFields: ["currentVersionId", "publishedVersionId"]`。
       已用真实 SQLite 连接验证首次写入与幂等重入两种路径均正确。
    另修复一处纯测试代码问题（不是生产代码缺陷）：
    `installation-state.property.spec.ts` 里 `fc.record()` 在某些收缩
    路径下产出 null-prototype 对象，TypeORM `InsertQueryBuilder.getValueSets()`
    的 `instanceof Object` 判断对这种对象为 false，误抛
    `InsertValuesMissingError`——改为插入前 `{ ...dirtyRow }` 展开成
    普通对象规避。

- [ ] 7. 三条 Correctness Properties 的属性测试
  - [x]* 7.1 编写 `seed-runner.property.spec.ts`
        **Feature: onboarding-seed-abstraction, Property 1: 种子写入对
        已存在记录是幂等的**：用 `fast-check` 对
        `fc.subarray(SEED_DEFINITIONS[0].rows, { minLength: 1 })` 做
        `fc.asyncProperty`（`numRuns: 100`）——预先写入被选中的子集 S，
        调用 `SeedRunnerService.run()` 后断言：(a) 不抛出任何唯一约束
        冲突错误；(b) S 中记录字段值保持不变；(c) `rows` 数组中不属于 S
        的记录被正确写入；每次迭代使用全新的内存 SQLite 连接
        （`:memory:`），避免跨迭代状态污染
    - _Requirements: 1.3_
  - [x]* 7.2 编写 `installation-state.property.spec.ts`
        **Feature: onboarding-seed-abstraction, Property 2:
        Installation_State 的判定只依赖 op_sys_database_info 表本身的
        状态**：`fc.asyncProperty` 对"其它表任意随机脏数据组合"×
        `fc.boolean()`（`infoTableExists`）× `fc.boolean()`
        （`hasEnvRecord`）做 100 次迭代——按参数控制两张表状态后调用
        `getInstallationState()`，断言返回结果只由
        `infoTableExists`/`hasEnvRecord` 决定，与其它表内容无关
    - _Requirements: 2.1_
  - [x]* 7.3 编写 `initialize-system-rollback.property.spec.ts`
        **Feature: onboarding-seed-abstraction, Property 3: 初始化流程
        在任意步骤失败时都完全回滚，失败后可安全重试**：
        `fc.asyncProperty` 对"失败注入点"（`SEED_DEFINITIONS` 中任意一条
        记录写入失败 / `createAdminUser()` 失败 / `setSystemInfo()` 失败 /
        `recordInitializationInfo()` 失败，四者之一，用
        `fc.constantFrom(...)` 枚举）做 100 次迭代——记录初始化前数据库
        全表快照，在选中的注入点 mock 抛错，调用
        `initializeSystem()` 断言抛出异常，断言数据库快照与调用前完全
        一致（完全回滚），移除 mock 后重新调用 `initializeSystem()`
        断言成功完成
    - _Requirements: 3.1, 3.2, 3.4_

- [x] 8. Checkpoint - 确保三条属性测试全部通过（每条至少 100 次迭代）
  - Ensure all tests pass, ask the user if questions arise.
  - 已验证：三个属性测试文件独立跑均全绿——`seed-runner.property.spec.ts`
    （Property 1，100 次迭代）、`installation-state.property.spec.ts`
    （Property 2，100 次迭代）、
    `system/setup/__tests__/initialize-system-rollback.property.spec.ts`
    （Property 3，100 次迭代 × 4 个失败注入点均覆盖，`fc.constantFrom`
    保证每次迭代随机抽取但整体 100 次运行下四个点均被覆盖多次）。
  - 复现 Property 3 的过程中额外发现并修复了第三个真实生产 bug：
    `SetupService.recordInitializationInfo()` 原来的 `getCount()` 存在性
    判断依赖 entity metadata，而 `op_sys_database_info` 没有注册 entity，
    导致**任何一次成功执行到第四步的初始化请求**都会抛
    `TypeORMError: Cannot get entity metadata for the given alias "info"`
    ——这条路径此前从未被真实跑通过（现状盘点里"MySQL 现状路径回归"这条
    验收项此前只验证过失败分支，未验证过全流程成功分支）。已改用与
    `getInstallationState()`/`setSystemInfo()` 一致的 `getRawOne()` 写法
    修复，详见该方法代码注释。

- [ ] 9. 三引擎（sqlite/postgresql/mysql）集成测试
  - [x]* 9.1 编写 `setup.sqlite-integration.spec.ts`（`DATABASE_PROVIDER=sqlite`，
        真实文件路径，非 `:memory:`）：依次调用 `GET /api/setup/status`
        （确认 `isInitialized: false`）→ `POST /api/setup/initialize`
        （传入账号/密码）→ 再次 `GET /api/setup/status`（确认
        `isInitialized: true`）→ `POST /api/login`（用刚创建的账号密码
        登录成功）；测试结束 `afterAll` 清理 `DATABASE_PROVIDER`/
        `SQLITE_DATABASE_PATH` 环境变量与临时数据库文件，避免污染同一
        Jest worker 内的其它测试文件
    - _Requirements: 4.1_
    - 已验证：4/4 通过。真实路由前缀为 `/api`。已加入 jest.unit.config.js
      testMatch 白名单，纳入常规回归
  - [x]* 9.2 编写 `setup.postgres-integration.ts`（沿用
        `category.postgres-integration.ts` 的"后缀+手动运行"模式，不纳入
        常规 CI，需要本地/CI Docker 临时起一个 PostgreSQL 实例）：跑同
        9.1 的完整流程（`GET status` → `POST initialize` → `GET status`
        → `POST login`）
    - _Requirements: 4.2_
    - 代码已产出并实际用 Docker PostgreSQL 15 容器验证过一次运行——
      运行结果：4 个测试全部失败，但失败原因是一个既存缺口（`type:
      "datetime"` 列类型在 PostgreSQL 下不受支持，`OperationLogEntity.
      createDate` 等 20+ 处字段命中），不是本次改造引入的回归，已记录
      到 requirements.md"已知不在本 spec 范围内"一节。测试代码本身
      （环境变量组合、`DB_SYNCHRONIZE` 开关调研、AppModule 启动方式）
      已验证是正确的——一旦既存缺口在 `database-resilience-abstraction`
      修复，本文件应该能直接跑通，不需要改动
  - [x]* 9.3 编写/复用 `setup.mysql-integration` 回归测试（现状默认路径），
        跑同 9.1 的完整流程，确认本次改造没有破坏现状最常用的路径
    - _Requirements: 4.3_
    - 已验证：用本机 docker-compose 现成的 MySQL 容器（`morphixai-cms-
      db-1`，已有完整 schema）实际跑通 3/3。过程中发现并修复了测试代码
      自身的一个 bug（账号 `mysqladmin-${Date.now()}` 超过 DTO 的
      `@MaxLength(20)` 限制），不是生产代码问题
  - [ ]* 9.4（未做）三份集成测试各自完成一次完整初始化后，追加断言：
        `op_sys_role`/`op_sys_role_menu`/`op_sys_document`/
        `op_sys_document_perm`/`op_sys_dictionary_collection`/
        `op_sys_dictionary`/`op_sys_category`/`op_sys_article`/
        `op_sys_article_version`、`op_sys_service_registry` 十张通用表的行数与内容
        在三引擎下一致，并单独断言 Auth baseline 的关系拓扑
        （对同一份预期数据做逐引擎断言，不要求三份测试互相读取对方结果）
    - _Requirements: 1.4, 4.4_

- [ ] 10. `optimus-ui` 侧 fixture 同步方案
  - [x] 10.1 创建 `packages/optimus-api/scripts/export-seed-definitions.mjs`：
        用 `ts-node`（或已编译的 `dist` 产物）`require` 出
        `seed-definitions.ts` 里的 `roleSeed`/`roleMenuSeed` 两个常量，
        序列化成 JSON，写入
        `packages/optimus-ui/src/constants/__fixtures__/seed-role-menu.generated.json`
        （只需这两个表的数据，`seedRoles.js`/`backendCodes.js` 不消费
        其它 7 张表）
    - _Requirements: 5.1_
  - [x] 10.2 改写 `packages/optimus-ui/src/constants/__fixtures__/seedRoles.js`：
        `loadSeedRoles()` 改为 `require("./seed-role-menu.generated.json")`
        后从 `roleSeed`/`roleMenuSeed` 的 JSON 内容构造 `Map<roleId,
        Set<permissionCode>>`，`ROLE_NAMES` 从 `roleSeed` 的 `name` 字段
        填充，不再用正则解析 `packages/optimus-api/db/*.sql`（删除
        `ROW_RE`/`ROLE_RE`/`roleMenuValueBlocks`/`stripComments`/`DB_DIR`
        等仅服务于 SQL 文本解析的代码）
    - _Requirements: 5.1, 5.3_
  - [x] 10.3 改写 `packages/optimus-ui/src/constants/__fixtures__/backendCodes.js`
        里 `loadRegistryCodes()`：确认它解析的是 `op_sys_service_registry`
        表（该表现状全部 `INSERT`/`ALTER` 语句仍分散在 `db/*.sql` 其它
        文件里，不属于本 spec Requirement 1 改造范围——不改动
        `loadRegistryCodes()` 的 SQL 解析逻辑；`loadBackendCodes()`
        （读取 `perm-baseline.json` 快照）同样不涉及种子数据格式变化，
        不需要改动。本任务只需在文件头注释里补充说明"`seedRoles.js` 已
        改为消费 `seed-role-menu.generated.json`，`backendCodes.js` 的
        两个函数保持读取现状数据源不变"，避免后续维护者误以为整个文件
        都需要跟着 Requirement 1 改造
    - _Requirements: 5.1_
  - [x]* 10.4 编写/更新 `seedRoles.test.js`：断言改造后 `loadSeedRoles()`
        的解析结果（角色 id 集合 `[1, 2, 3]`、每个角色持有的权限码集合）
        与改造前对旧 `optimus-minimal.sql` 的解析结果完全一致（回归快照
        比较，example-based，对应 Requirement 1.2 的跨端复核）——可以在
        改造前先跑一次现状 `loadSeedRoles()` 保存快照，再在改造后的测试
        里断言新实现返回值与快照相等
    - _Requirements: 5.2_
  - [x] 10.5 创建 `scripts/check-seed-fixture-sync.mjs`（同
        `scripts/perm-snapshot.mjs --check` 的模式）：重新从
        `seed-definitions.ts` 生成一份内存版本，与
        `seed-role-menu.generated.json` 深比较，不一致则非零退出并打印
        差异摘要
    - _Requirements: 5.3, 5.4_
  - [x] 10.6 在 `.github/workflows/perm-codes.yml` 里新增一步"校验种子
        fixture 与 Seed_Definition 一致"，运行
        `node scripts/check-seed-fixture-sync.mjs`，与现有"校验角色可达
        端点未漂移"步骤同级（放在其后），确保"改了种子数据忘记重新生成
        JSON"在 CI 阶段被拦住
    - _Requirements: 5.3, 5.4_
  - [x]* 10.7 确认 `routes.perm-consistency.test.js` 本体不需要修改
        （Requirement 5.3 要求解析逻辑代码不变，只是 `seedRoles.js`
        内部数据源变了），运行该测试文件确认全部断言仍然通过
    - _Requirements: 5.2, 5.3_

- [ ] 11. Checkpoint - 确保任务 9/10 全部测试通过（sqlite/mysql 集成
      测试纳入本次验证，postgres 集成测试若本地无 Docker 环境可手动
      运行后报告结果）
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- 标记 `*` 的子任务是测试类子任务（单元测试/属性测试/集成测试），按本
  workflow 约定不由本次任务执行自动实现——它们仍然是交付物的一部分，
  只是不计入"必须实现"的核心任务范围
- 任务 2.4（新增 `fast-check` devDependency）必须先于任务 7 的属性测试
  编写
- 任务 5（事务收归）依赖任务 2（SeedRunnerService）与任务 3
  （ensureDatabaseInfoTable）均已完成，因为 `initializeDatabase()` 的
  重写直接调用这两者
- 任务 4（getInstallationState 单点化）与任务 3（建表）可以并行开始，
  但任务 4.2 替换 `shouldInitializeDatabase()`/
  `getDatabaseInitializationStatus()` 内部实现时需要 `ensureDatabaseInfoTable()`
  已存在（复用同一张表判定逻辑）
- 任务 9（三引擎集成测试）依赖任务 5（事务收归）已完成，因为它验证的
  是改造后的完整 `/api/setup/initialize` 流程
- 任务 10（optimus-ui fixture）依赖任务 1（Seed_Definition 是纯数据
  模块）已完成，可以与任务 2-9 并行推进
- `partner-service`/`marketing-service` 不在本任务列表范围内
  （Requirement 6，现状保持不变，无需任何代码改动）
- `db/` 目录下其它 17 个历史一次性迁移 SQL 文件的改造不在本任务列表
  范围内
- e2e 测试基建 `database-test.helper.ts` 的 `initializeWithSeedData()`/
  `resetDatabase()` 是否清理留给实施阶段按"顺手清理"处理，不作为强制
  验收项，未在本任务列表中单独列出

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["1.3", "2.1", "2.4", "3.1", "4.1"] },
    { "id": 3, "tasks": ["2.2", "3.2", "4.2"] },
    { "id": 4, "tasks": ["2.3", "2.5", "3.3", "4.3"] },
    { "id": 5, "tasks": ["5.1"] },
    { "id": 6, "tasks": ["5.2"] },
    { "id": 7, "tasks": ["5.3"] },
    { "id": 8, "tasks": ["5.4"] },
    { "id": 9, "tasks": ["7.1", "7.2", "7.3"] },
    { "id": 10, "tasks": ["9.1", "9.2", "9.3", "10.1"] },
    { "id": 11, "tasks": ["9.4", "10.2", "10.3"] },
    { "id": 12, "tasks": ["10.4", "10.5"] },
    { "id": 13, "tasks": ["10.6", "10.7"] }
  ]
}
```
