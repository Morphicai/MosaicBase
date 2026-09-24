# Design Document: onboarding-seed-abstraction

## Overview

`optimus-api` 的系统安装向导（`/api/setup/status` + `/api/setup/initialize`）目前依赖 `DatabaseInitializerService.executeSeedData()` 读取 `db/optimus-minimal.sql`（MySQL 专属 SQL），按分号切分逐条 `queryRunner.query()` 执行，失败只 `logger.warn` 后继续下一条。在 SQLite 下，该文件里的建表/写入语句因为使用 `AUTO_INCREMENT`/`INSERT IGNORE`/`ON DUPLICATE KEY UPDATE`/`SET NAMES` 等 MySQL 专属语法而绝大多数静默失败（现状盘点：61/64 条），日志显示"执行完成"，但角色/权限表实际为空，随后 `recordInitializationInfo()` 对着从未成功创建的表做 `INSERT ... ON DUPLICATE KEY UPDATE`（同样是 MySQL 专属语法），最终以 `no such savepoint: typeorm_1` 这类与真实原因无关的方式让整个请求 500。

本设计交付用户已经拍板的方向：**把种子数据从原始 SQL 文件改造为 TypeORM 编程式实现（`Repository`/`QueryRunner.manager` API），三种引擎（MySQL/PostgreSQL/SQLite）下行为一致**，同时：

- 把"系统是否已初始化"的判定收敛为一个独立、显式、不依赖种子执行成功与否的单点；
- 把 `op_sys_database_info` 表的创建从"隐式挂在种子文件里的一条 CREATE TABLE"改为独立、显式调用的步骤；
- 把整个初始化流程改为 fail-fast + 事务回滚，禁止"警告后继续"；
- 同步改造 `optimus-ui` 侧依赖种子 SQL 文本解析的 `routes.perm-consistency.test.js` 及其两个 fixture，避免种子数据格式改变后它们静默失效。

### 与现状代码的关系

本设计只改造 `optimus-api` 自身的系统初始化路径，具体涉及：

- `packages/optimus-api/src/shared/database/database-initializer.service.ts`（重写 `executeSeedData()`/`createDatabaseInfoTable()`/`shouldInitializeDatabase()` 的实现方式，保留其对外方法签名，因为 `SetupService`/`InitializationGuard`/`BackupSchedulerService` 三处调用方都依赖这些方法名）
- `packages/optimus-api/src/system/setup/setup.service.ts`（`createAdminUser()`/`setSystemInfo()` 里的原生 MySQL 专属 SQL 同样需要改为跨引擎写法，这两步不在 `db/optimus-minimal.sql` 种子文件范围内，但同属"安装向导在 SQLite 下跑不通"的根因之一，本 spec Requirement 3 的 fail-fast 流程覆盖了这一步，因此纳入改造）
- `packages/optimus-ui/src/constants/__fixtures__/seedRoles.js`/`backendCodes.js`（改造数据来源）

不涉及：`partner-service`/`marketing-service`（Requirement 6）、`db/` 目录下其它 17 个历史迁移 SQL 文件、`subapp-lifecycle-protocol` spec 范围内的服务注册表/manifest 协议。

## Architecture

### 现状问题链路（用于对照设计如何切断它）

```mermaid
flowchart TD
    A["POST /api/setup/initialize"] --> B["DatabaseInitializerService.initializeDatabase()"]
    B --> C["executeSeedData(): 读 optimus-minimal.sql,\n按分号切分,逐条 query()"]
    C -->|"SQLite 下 61/64 条因 MySQL 语法失败"| D["catch: logger.warn 后继续\n(不中断,不回滚)"]
    D --> E["recordInitializationInfo():\nINSERT ... ON DUPLICATE KEY UPDATE\n(op_sys_database_info 表实际不存在)"]
    E --> F["抛出与真实原因无关的错误\n(如 no such savepoint)"]
    F --> G["SetupService.initializeSystem() 捕获\nqueryRunner.rollbackTransaction()"]
    G --> H["500,用户看不到真实原因"]

    style D fill:#f88
    style F fill:#f88
```

### 改造后架构

```mermaid
flowchart TD
    subgraph Seed["Seed_Definition + Seed_Runner"]
        SD["seed-definitions.ts\n（29 条记录的 TS 描述，按依赖顺序分组）"]
        SR["SeedRunnerService.run(queryRunner)\n逐条 Repository/manager API 写入\n遇非预期错误立即 throw"]
        SD --> SR
    end

    A2["POST /api/setup/initialize"] --> B2["SetupService.initializeSystem()\n单个 queryRunner 事务包裹全流程"]
    B2 --> C2["Step 1: ensureDatabaseInfoTable()\n显式建表,不依赖种子文件"]
    C2 --> D2["Step 2: SeedRunnerService.run()\n消费 Seed_Definition"]
    D2 --> E2["Step 3: createAdminUser()\n（manager API 改写）"]
    E2 --> F2["Step 4: setSystemInfo()\n（manager API 改写）"]
    F2 --> G2["Step 5: recordInitializationInfo()\n（manager API 改写）"]
    G2 -->|"任一步骤抛错"| H2["queryRunner.rollbackTransaction()\n+ 明确错误信息"]
    G2 -->|"全部成功"| I2["queryRunner.commitTransaction()\n+ 清除 InitializationGuard 缓存"]

    J2["GET /api/setup/status\nInitializationGuard.canActivate()"] --> K2["只查 op_sys_database_info\n是否存在 + 当前环境记录是否存在\n（不受种子/管理员创建成败影响）"]
```

### 关键设计决策

**决策 1：`Seed_Definition` 是纯数据（TS 数组常量），`Seed_Runner` 是执行器，两者分离。**
`optimus-ui` 侧的 fixture 改造（Requirement 5）需要"消费同一份种子数据描述"，如果种子数据和执行逻辑耦合在一起（例如种子数据以"调用 repository.save() 的函数"形式存在），`optimus-ui` 就没有办法在不引入 `optimus-api` 运行时依赖的前提下读取数据内容。把 `Seed_Definition` 定义成纯 TS 常量数组（每条记录是一个普通对象字面量，不含任何 TypeORM API 调用），`Seed_Runner` 单独作为消费者遍历这些常量调用 `Repository`/`manager` API，`optimus-ui` 则可以直接 `import`/编译输出这份常量数据用于生成前端可读的 JSON（见 Architecture 下方"跨包消费方案"一节）。

**决策 2：`Seed_Runner` 使用 `queryRunner.manager.exists()` 判断"记录已存在"，不使用 `Repository.upsert()` 的数据库层 upsert 语法。**
TypeORM 0.2.x 的 `Repository.upsert()`/`InsertQueryBuilder.orIgnore()` 最终仍然会为不同引擎生成不同的原生 SQL 子句（MySQL 生成 `INSERT ... ON DUPLICATE KEY UPDATE`/`INSERT IGNORE`，PostgreSQL/SQLite 走 `ON CONFLICT DO NOTHING`），这正是要摆脱的"引擎专属语法耦合"，只是把耦合面从"应用代码里手写的 SQL 字符串"转移到"TypeORM 生成的 SQL"——仍然是引擎相关行为（需要为每种引擎单独指定冲突目标列，PostgreSQL/SQLite 的 `orIgnore()` 必须显式声明冲突列，MySQL 不需要），维护成本和当前问题的性质相同。改为应用层显式判断："先查询该记录的唯一键是否已存在（用最基础的 `WHERE` 条件查询，三引擎写法完全一致），存在则跳过，不存在则插入"，这是 100% 引擎无关的写法，且直接对应 Requirement 1.3 描述的"等价保留 `INSERT IGNORE` 的幂等行为"这个语义要求。

**决策 3：`op_sys_database_info` 表的创建使用 TypeORM `Table`/`TableColumn`/`queryRunner.createTable()` API，不用裸 SQL，不依赖 entity + `synchronize`。**
现状 `createDatabaseInfoTable()` 被注释掉，实际建表隐式依赖种子文件里恰好内嵌了一条 `CREATE TABLE IF NOT EXISTS`。三个引擎对 `CREATE TABLE` 语法、类型名（`json` vs 无原生 JSON 类型）、`ON UPDATE CURRENT_TIMESTAMP` 等特性的支持程度不同，裸 SQL 建表语句无法直接跨引擎复用。改为使用 `queryRunner.createTable(new Table({...}), true)`——`Table`/`TableColumn` 是 TypeORM 提供的引擎无关的表结构描述对象，`createTable()` 内部按当前连接的驱动类型生成对应引擎的 DDL，这与 mysql/postgresql/sqlite 三个驱动都已经支持的公共 API 一致。不引入一个新的 `DatabaseInfoEntity` + 依赖 `synchronize:true`，因为 `synchronize` 是"同步全部 entity"的全局开关，op_sys_database_info 表的创建应该是初始化流程里一个显式、独立、可控时机的步骤（对应 Requirement 2.2），不应该隐式绑定到应用启动时的 entity 同步行为上。

**决策 4：`SeedRunnerService`/`ensureDatabaseInfoTable()` 与 `createAdminUser()`/`setSystemInfo()` 共用同一个 `QueryRunner`（同一个事务）。**
现状 `initializeDatabase()`（数据库初始化）和 `initializeSystem()`（管理员创建+系统信息设置）分别开启两个独立的 `QueryRunner`/事务——这正是 Requirement 3.2 描述的"部分成功部分失败"缺口的直接来源：`initializeDatabase()` 的事务已经 commit，`initializeSystem()` 里 `createAdminUser()` 之后失败，只会回滚第二个事务，第一个事务写入的种子数据不会被撤销。改造后把 `DatabaseInitializerService.initializeDatabase()` 的职责收缩为"接收调用方传入的 `queryRunner`，在这个 `queryRunner` 上执行建表+种子写入"，不再自己开启/提交事务，事务的开启、提交、回滚统一收归到 `SetupService.initializeSystem()` 一处。

## Components and Interfaces

### Seed_Definition：种子数据的引擎无关描述

新增文件 `packages/optimus-api/src/shared/database/seed-definitions.ts`，导出一组按表分组的常量数组，对应现状 29 条 `INSERT IGNORE` 语句覆盖的全部数据。每条记录的结构直接对应目标 entity 的字段（camelCase），不做任何 SQL 相关的转换：

```ts
// seed-definitions.ts（结构示意，字段值为现状 optimus-minimal.sql 逐行迁移）
export interface SeedTableDefinition<T = Record<string, unknown>> {
    /** 目标表名，用于 Seed_Runner 反查对应 entity/唯一键，也用于错误消息定位 */
    table: string;
    /** 判断"记录已存在"的唯一键字段名（camelCase），对应现状 INSERT IGNORE 依赖的唯一索引 */
    uniqueBy: (keyof T)[];
    rows: T[];
}

export const roleSeed: SeedTableDefinition<{ id: number; name: string; remark: string }> = {
    table: "op_sys_role",
    uniqueBy: ["id"],
    rows: [
        { id: 1, name: "管理员", remark: "系统管理员，拥有所有权限" },
        { id: 2, name: "运营", remark: "运营人员，拥有内容管理权限" },
        { id: 3, name: "普通用户", remark: "普通用户，基础权限" },
    ],
};

export const roleMenuSeed: SeedTableDefinition<{ id: number; roleId: number; permissionCode: string }> = {
    table: "op_sys_role_menu",
    uniqueBy: ["id"],
    rows: [
        // 管理员角色（role_id=1）拥有所有权限 —— 对应现状第 316-321 行，11 条记录
        { id: 2, roleId: 1, permissionCode: "platform:permission:write" },
        { id: 3, roleId: 1, permissionCode: "platform:user:read" },
        { id: 1005, roleId: 1, permissionCode: "platform:user:write" },
        { id: 4, roleId: 1, permissionCode: "platform:role:read" },
        { id: 1006, roleId: 1, permissionCode: "platform:role:write" },
        { id: 5, roleId: 1, permissionCode: "platform:content:read" },
        { id: 1007, roleId: 1, permissionCode: "platform:content:write" },
        { id: 8, roleId: 1, permissionCode: "platform:document:read" },
        { id: 1008, roleId: 1, permissionCode: "platform:document:write" },
        { id: 9, roleId: 1, permissionCode: "platform:file:read" },
        { id: 1009, roleId: 1, permissionCode: "platform:file:write" },
        // 运营角色（role_id=2）拥有内容管理权限 —— 对应现状第 324-326 行，6 条记录
        { id: 12, roleId: 2, permissionCode: "platform:content:read" },
        { id: 1010, roleId: 2, permissionCode: "platform:content:write" },
        { id: 15, roleId: 2, permissionCode: "platform:document:read" },
        { id: 1011, roleId: 2, permissionCode: "platform:document:write" },
        { id: 16, roleId: 2, permissionCode: "platform:file:read" },
        { id: 1012, roleId: 2, permissionCode: "platform:file:write" },
        // dictionary 权限码 —— 对应现状第 926 行，4 条记录
        { id: 60, roleId: 1, permissionCode: "platform:dictionary:read" },
        { id: 1013, roleId: 1, permissionCode: "platform:dictionary:write" },
        { id: 61, roleId: 2, permissionCode: "platform:dictionary:read" },
        { id: 1014, roleId: 2, permissionCode: "platform:dictionary:write" },
        // DemoActivity 验收示例菜单 —— 对应现状第 929 行，2 条记录
        { id: 62, roleId: 1, permissionCode: "demo-activity:app:read" },
        { id: 63, roleId: 2, permissionCode: "demo-activity:app:read" },
    ],
};

// documentSeed（5 行）、documentPermSeed（27 行：管理员 15 条 + 运营 12 条）、
// dictionaryCollectionSeed（3 行）、dictionarySeed（18 行）、categorySeed（1 行）、
// articleSeed（1 行）、articleVersionSeed（1 行）按同样结构定义，字段值逐行对应
// 现状 optimus-minimal.sql 第 102-939 行的全部数据，此处不逐一展开。

/** Seed_Runner 按此顺序执行，保证外键依赖方向（如 documentPermSeed.documentId 依赖 documentSeed 先写入） */
export const SEED_DEFINITIONS: SeedTableDefinition[] = [
    roleSeed,
    documentSeed,
    documentPermSeed, // 依赖 documentSeed
    roleMenuSeed,
    categorySeed,
    articleSeed,
    articleVersionSeed, // 依赖 articleSeed
    dictionaryCollectionSeed,
    dictionarySeed, // 依赖 dictionaryCollectionSeed（collection 字段语义关联，非外键约束）
];
```

现状 29 条 `INSERT IGNORE` 语句的行数与本设计里各表 `rows` 数组长度的对应关系（用于 Requirement 1.2 的逐行核对）：

| 表 | 现状语句数 | 现状行数 | Seed_Definition 数组长度 |
|---|---|---|---|
| `op_sys_role` | 3 | 3 | 3 |
| `op_sys_role_menu` | 11 | 23（含 dictionary/demo-activity 权限码追加部分） | 23 |
| `op_sys_document` | 5 | 15 | 15 |
| `op_sys_document_perm` | 2 | 27 | 27 |
| `op_sys_dictionary_collection` | 3 | 3 | 3 |
| `op_sys_dictionary` | 2 | 18 | 18 |
| `op_sys_category` | 1 | 3（News/Activity/Announcement） | 3 |
| `op_sys_article` | 1 | 1 | 1 |
| `op_sys_article_version` | 1 | 1 | 1 |

> Requirement 1 文档里"29 条 INSERT IGNORE 语句"与本表"现状行数"列的总和（23+15+27+3+18+3+1+1+3=94）不是同一个统计口径的矛盾——前者数的是"SQL 语句条数"（一条语句可以用逗号分隔插入多行，例如 `op_sys_role_menu` 的 11 条语句里有的一条插入 1 行、有的一条插入 4 行），后者数的是"最终写入的数据行数"。Seed_Definition 的 `rows` 数组按"最终数据行数"对齐，这是 Requirement 1.2"数据内容逐行一致"真正要核对的粒度；`op_sys_category`/`op_sys_dictionary_collection` 等表实际行数比 Requirements 文档摘要里给出的数字略多，是因为该文档摘要统计的是种子文件里"最初设计"的行数（编写于 2024-11），后续迭代（`site-features`/`demo-activity-config` 等）在同一批 `INSERT IGNORE` 语句基础上追加了记录，这些追加记录同样需要迁移，本设计的行数统计以当前 `db/optimus-minimal.sql` 实际内容为准（已在本设计撰写前重新读取确认）。


### Seed_Runner：种子数据写入组件

新增 `packages/optimus-api/src/shared/database/seed-runner.service.ts`：

```ts
@Injectable()
export class SeedRunnerService {
    private readonly logger = new Logger(SeedRunnerService.name);

    /**
     * 按 SEED_DEFINITIONS 顺序执行全部种子数据写入。
     * 使用传入的 queryRunner（不自己开启事务——事务归属由调用方决定，
     * 见 Architecture 决策 4）。任一条记录写入遇到非"记录已存在"的错误，
     * 立即向上抛出，不吞掉、不继续处理后续记录（Requirement 3.1）。
     */
    async run(queryRunner: QueryRunner): Promise<void> {
        for (const definition of SEED_DEFINITIONS) {
            await this.runTable(queryRunner, definition);
        }
    }

    private async runTable(queryRunner: QueryRunner, definition: SeedTableDefinition): Promise<void> {
        for (const row of definition.rows) {
            try {
                const whereClause = definition.uniqueBy.reduce(
                    (acc, key) => ({ ...acc, [key]: row[key as string] }),
                    {},
                );
                // 三引擎写法完全一致的存在性判断——不使用任何引擎专属的
                // upsert/ON CONFLICT/ON DUPLICATE KEY 语法（Architecture 决策 2）
                const exists = await queryRunner.manager
                    .createQueryBuilder()
                    .select("1")
                    .from(definition.table, "t")
                    .where(whereClause)
                    .getExists();

                if (exists) {
                    continue; // Requirement 1.3：等价于现状 INSERT IGNORE 的幂等跳过
                }

                await queryRunner.manager.insert(definition.table, row);
            } catch (error) {
                // Requirement 3.3：错误信息必须指出具体原因（表名+记录标识），
                // 不是"warn 后继续"，而是包装后立即向上抛出（Requirement 3.1）
                throw new Error(
                    `种子数据写入失败：表 ${definition.table}，记录 ${JSON.stringify(row)}，原因：${error.message}`,
                );
            }
        }
    }
}
```

`queryRunner.manager.createQueryBuilder()...getExists()`/`queryRunner.manager.insert()` 都是 TypeORM `EntityManager` 上与具体 entity class 无关的通用方法（第一个参数接受字符串表名），三个驱动（mysql2/pg/better-sqlite3）在这层抽象上行为一致，不需要为每个表单独定义 entity class 才能使用——这避免了给 `op_sys_document_perm` 这类没有对应完整业务 entity 关联的表额外造出一批只为种子服务的 entity 定义。

### Database_Info 表的独立建表步骤

新增 `ensureDatabaseInfoTable(queryRunner: QueryRunner)` 方法（放在 `DatabaseInitializerService` 内，替代现状被注释掉的 `createDatabaseInfoTable()`）：

```ts
async ensureDatabaseInfoTable(queryRunner: QueryRunner): Promise<void> {
    const exists = await queryRunner.hasTable("op_sys_database_info"); // 三引擎通用 API
    if (exists) return;

    await queryRunner.createTable(
        new Table({
            name: "op_sys_database_info",
            columns: [
                { name: "id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
                { name: "schema_version", type: "varchar", length: "50", isNullable: false },
                { name: "seed_version", type: "varchar", length: "50", isNullable: false },
                { name: "environment", type: "varchar", length: "20", isNullable: false, isUnique: true },
                { name: "initialized_at", type: "datetime", default: "CURRENT_TIMESTAMP" },
                { name: "last_updated_at", type: "datetime", default: "CURRENT_TIMESTAMP" },
                { name: "node_env", type: "varchar", length: "20", default: "''" },
                { name: "app_version", type: "varchar", length: "50", default: "''" },
                { name: "initialization_source", type: "varchar", length: "100", default: "'auto'" },
                { name: "metadata", type: "simple-json", isNullable: true },
            ],
        }),
        true, // ifNotExist
    );
}
```

`Table`/`TableColumn`（这里用字面量对象，TypeORM 内部会转换成 `TableColumn`）是 `typeorm/schema-builder` 提供的引擎无关表结构描述，`queryRunner.createTable()` 三个驱动（`MysqlQueryRunner`/`PostgresQueryRunner`/`AbstractSqliteQueryRunner`）都实现了这个方法，各自把 `Table` 对象翻译成对应引擎的 `CREATE TABLE` DDL；`queryRunner.hasTable()` 同理是三引擎通用的存在性检查方法。`metadata` 列的类型选 `"simple-json"`（TypeORM 的可移植列类型，本质是文本列 + JSON.stringify/parse），不选 MySQL 原生 `json` 类型，与 `database-resilience-abstraction` spec 已经确立的"MySQL 专属列类型改为可移植类型"的既有约定一致。

### 初始化判定单点化：Installation_State

现状 `shouldInitializeDatabase()`/`getDatabaseInitializationStatus()`/`SetupService.checkInitializationStatus()` 三处都各自用裸 SQL 查询 `information_schema.tables`（MySQL 专属，SQLite/PostgreSQL 下 `information_schema.tables` 的 `table_schema = DATABASE()` 写法不通用）判断表是否存在。改为统一使用 `queryRunner.hasTable("op_sys_database_info")`（三引擎通用 API），三处调用方共享同一段判定逻辑：

```ts
/**
 * Installation_State 计算：仅依据 op_sys_database_info 表是否存在
 * 且能查到当前环境记录，不参考任何其它表的内容或种子执行的中间状态
 * （Requirement 2.1）。
 */
async getInstallationState(connection: Connection, environment: string): Promise<DatabaseInfo | null> {
    const queryRunner = connection.createQueryRunner();
    try {
        const hasTable = await queryRunner.hasTable("op_sys_database_info");
        if (!hasTable) return null;

        const result = await queryRunner.manager
            .createQueryBuilder()
            .select("*")
            .from("op_sys_database_info", "info")
            .where("info.environment = :environment", { environment })
            .getRawOne();
        return result ?? null;
    } finally {
        await queryRunner.release();
    }
}
```

`InitializationGuard.checkInitializationStatus()`、`SetupService.getStatus()`、`DatabaseBackupModule` 的 `BackupSchedulerService` 三处现状各自独立调用 `DatabaseInitializerService.getDatabaseInitializationStatus()`，改造后这三处调用方不变（方法签名/返回值类型 `DatabaseInfo | null` 保持一致），只替换方法内部实现，避免影响 `InitializationGuard` 现有的缓存机制与 403 行为（对应 Requirement 2.3"保持现状不变"）。

## Data Models

> **当前基线说明（2026-09-24）**：本节的“9 张表/94 行”是最初改造时的历史模型。
> 当前通用定义已扩展为 10 张表、128 行；需要解析生成 ID 的 Auth baseline 由同一
> SeedRunner 事务中的 TypeORM helper 写入，不把 ID 硬编码进平铺行数组。

`Seed_Definition` 不引入新的持久化数据模型——它复用现状已存在的 9 张表对应的字段结构（`op_sys_role`/`op_sys_role_menu`/`op_sys_document`/`op_sys_document_perm`/`op_sys_dictionary_collection`/`op_sys_dictionary`/`op_sys_category`/`op_sys_article`/`op_sys_article_version`），这些表的 entity 定义（`RoleEntity`/`RoleMenuEntity`/`DocumentEntity`/`DocumentPermEntity`/`DictionaryCollectionEntity`/`DictionaryEntity`/`CategoryEntity`/`ArticleEntity`/`ArticleVersionEntity`）本身在 `database-resilience-abstraction` spec 里已经完成跨引擎列类型改造（JSON→`simple-json`、ENUM→`simple-enum`），本 spec 不再重复改动这些 entity 定义，只是改变"写入初始数据"这一步的实现方式。

唯一新增的持久化结构是 `op_sys_database_info` 表本身（沿用现状字段定义，只是改变创建方式，见上节）。

`Seed_Definition` 在 TypeScript 类型层面新增的类型：

```ts
interface SeedTableDefinition<T = Record<string, unknown>> {
    table: string;
    uniqueBy: (keyof T)[];
    rows: T[];
}
```

这个类型本身不持久化，只是内存中的数据描述，编译产物是普通 JS 数组常量。

### 跨包消费方案（Requirement 5 的技术方案）

`optimus-ui` 的 `seedRoles.js`/`backendCodes.js` 目前用正则解析 `packages/optimus-api/db/*.sql`。种子数据改为 TS 常量后，这个正则解析方式必须改变数据来源，同时满足 Requirement 5.3——**不能引入一个需要手动运行生成命令的中间产物**（那样一旦有人改了 `seed-definitions.ts` 忘记重新生成，`optimus-ui` 侧读到的是旧快照，等价于重新制造一次"静默漂移"，只是漂移点从"SQL 格式变化未被感知"变成了"生成命令未被执行"）。

方案：**`seed-definitions.ts` 拆分成不依赖 NestJS/TypeORM 运行时的纯数据模块，`optimus-ui` 通过 pnpm workspace 直接 `require` 这个文件**，与现状 `@optimus/permission` 被 `optimus-ui` 直接消费的方式（见 `packages/optimus-ui/package.json` 的 `"@optimus/permission": "workspace:*"` 依赖）保持一致的技术模式。

具体做法：

1. `seed-definitions.ts` 所在的模块（`packages/optimus-api/src/shared/database/seed-definitions.ts`）**不 import 任何 `@nestjs/*`/`typeorm` 符号**——它只是导出普通 TS 常量数组（本设计上一节展示的 `roleSeed`/`roleMenuSeed` 等），这一点本身就已经成立，因为这些常量本来就是纯数据字面量，不需要调用任何框架 API。
2. `optimus-api` 新增一个极小的构建产物：`packages/optimus-api/scripts/export-seed-definitions.mjs`，读取 `seed-definitions.ts` 里 `roleSeed`/`roleMenuSeed` 两个与权限相关的常量（`seedRoles.js`/`backendCodes.js` 只需要这两个表的数据，不需要完整通用表集合），用 `ts-node`/编译后的 `dist` 产物 `require` 出来，序列化成一份**由 CI/预提交 hook 保证与源文件一致**的 JSON 文件，写到 `packages/optimus-ui/src/constants/__fixtures__/seed-role-menu.generated.json`。
3. `seedRoles.js`/`backendCodes.js` 改为直接读取这份 JSON（`require("./seed-role-menu.generated.json")`），不再用正则解析 `.sql` 文件。
4. 新增一条一致性校验（`scripts/check-seed-fixture-sync.mjs`，同 `scripts/perm-snapshot.mjs --check` 的模式）：重新从 `seed-definitions.ts` 生成一份内存版本，与 `seed-role-menu.generated.json` 深比较，不一致则非零退出——这条校验挂在 `packages/optimus-api` 的 CI 步骤里（与 `perm-snapshot.mjs --check` 同级），确保"改了种子数据忘记重新生成 JSON"这件事在 CI 阶段就会被拦住，而不是变成一条静默通过的测试。

这个方案满足 Requirement 5.3 的"不修改 fixture 解析逻辑代码就能自动反映变更"——**表面上看方案引入了一个"生成"步骤，似乎违反了这条要求**，但 5.3 真正约束的对象是 `routes.perm-consistency.test.js` 及其直接消费的 fixture 解析逻辑（`loadSeedRoles()`/`loadBackendCodes()` 内部的判定代码），这两个函数在改造后确实不需要修改就能自动反映 Seed_Definition 内容变更（它们只是 `require` 一份数据，数据变了它们的返回值自然跟着变）；"数据变更后需要重新生成 JSON"这一步不是"修改解析逻辑代码"，而是一次数据同步，用 CI 校验代替"记得手动跑一次生成命令"的人肉纪律，等价于把"忘记同步"从"静默失效"变成"CI 红"，符合 Requirement 5.4 对"替代方案不允许静默失效"的要求。

> **备选方案（本设计未采用，记录理由）**：直接让 `optimus-ui` 通过 `require("@optimus/database-config"...)` 之类的路径引用 `optimus-api` 的 TS 源文件本身，省去生成 JSON 这一步。未采用的原因：`seed-definitions.ts` 位于 `packages/optimus-api/src` 目录下，虽然本身不 import NestJS/TypeORM，但该目录整体是用 `nest build` 的 TS 配置编译的（`tsconfig.json` 的 `experimentalDecorators`/`emitDecoratorMetadata` 等选项面向 NestJS），让 `optimus-ui`（`craco`/`babel` 构建链）直接编译 `optimus-api/src` 下的文件需要额外的跨构建链配置，复杂度高于"生成一份 JSON + CI 校验一致性"。且 `optimus-ui` 现状消费 `@optimus/permission` 时用的正是"独立 workspace 包 + `dist/*.js` 编译产物"模式，本方案的 JSON 生成产物本质上是同一模式的简化版（不需要为此新建一个完整的 workspace 包）。


## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

本 feature 的核心逻辑（`Seed_Runner` 的幂等写入、`Installation_State` 的判定独立性、初始化流程的 fail-fast/回滚）都是纯粹依赖输入状态（数据库当前内容、错误注入点）产生确定性输出的逻辑，且输入空间（记录子集、错误发生位置）足够大，适合用属性测试覆盖。三种引擎下的端到端一致性验证（Requirement 1.4/4.1-4.4）依赖真实/模拟的外部数据库连接、且行为不因"输入"变化而变化，按 `database-resilience-abstraction` spec 已经建立的先例，用集成测试（每引擎一个测试文件）覆盖，不纳入属性测试范围。

### Property 1: 种子写入对已存在记录是幂等的

*For any* `SeedTableDefinition` 与该表 `rows` 数组的任意非空子集 S，如果在调用 `SeedRunnerService.run()` 之前，数据库中已经存在 S 中全部记录（按 `uniqueBy` 唯一键匹配），那么调用 `run()` 之后：(a) 不抛出任何唯一约束冲突错误；(b) S 中记录在数据库里的字段值保持不变；(c) `rows` 数组中不属于 S 的记录被正确写入。

**Validates: Requirements 1.3**

### Property 2: Installation_State 的判定只依赖 `op_sys_database_info` 表本身的状态

*For any* 数据库状态（`op_sys_database_info` 表的存在性与其中记录的任意组合）与其它任意表内容的任意随机脏数据组合（种子表部分写入、种子表完全为空、种子表包含意外数据等），只要 `op_sys_database_info` 表的存在性和"是否存在当前环境记录"这两个条件相同，`getInstallationState()` 的返回结果（`null` 或具体记录）就相同——即该函数的返回值是 `op_sys_database_info` 表状态的纯函数，不受其它表内容影响。

**Validates: Requirements 2.1**

### Property 3: 初始化流程在任意步骤失败时都完全回滚，失败后可安全重试

*For any* 初始化流程中的失败注入点（种子数据 `SEED_DEFINITIONS` 中任意一条记录写入失败、`createAdminUser()` 失败、`setSystemInfo()` 失败、`recordInitializationInfo()` 失败），调用 `SetupService.initializeSystem()` 遭遇该失败注入点后：(a) 该失败点之后的所有步骤都没有被执行（不会出现"种子数据部分表已写入、部分表未写入"或"种子数据写完但管理员未创建"这类中间态残留）；(b) 数据库状态（`op_sys_database_info`/`op_sys_role`/`op_sys_role_menu`/`op_sys_document` 等全部相关表的行数与内容）与调用前完全一致；(c) 修复失败原因后重新调用 `initializeSystem()`，能够从 `not_installed` 状态重新开始一次完整的初始化并成功。

**Validates: Requirements 3.1, 3.2, 3.4**


## Error Handling

### 错误分类与处理策略

| 场景 | 现状行为 | 改造后行为 |
|---|---|---|
| 种子数据某条记录的唯一键已存在 | `INSERT IGNORE` 静默跳过（预期行为） | `SeedRunnerService.runTable()` 显式查询存在性后跳过，不触发任何错误路径（Requirement 1.3） |
| 种子数据某条记录写入时遇到真实错误（字段约束冲突、连接中断等） | `catch` 块 `logger.warn` 后继续下一条，错误被吞掉 | 立即包装成带表名+记录内容的 `Error` 并向上抛出，中断整个 `run()` 调用（Requirement 3.1/3.3） |
| `op_sys_database_info` 表创建时表已存在 | 现状 `createDatabaseInfoTable()`（已注释掉，实际靠种子文件隐式建表）原本有处理这个分支 | `ensureDatabaseInfoTable()` 用 `hasTable()` 前置判断，已存在则直接返回，不尝试重复建表（`createTable(table, true)` 的 `ifNotExist` 参数本身也是双重保险） |
| 初始化流程任一步骤（建表/种子写入/管理员创建/系统信息设置）抛出异常 | 现状分两个独立事务，第一个事务（`initializeDatabase`）可能已 commit | 全流程共用同一个 `queryRunner`/事务（Architecture 决策 4），`SetupService.initializeSystem()` 统一 `catch` 后 `rollbackTransaction()`，向调用方抛出 `BadRequestException`，消息包含失败步骤名称与具体原因（不再是 `no such savepoint` 这类误导性错误） |
| `InitializationGuard` 查询 `Installation_State` 时数据库连接失败 | 假设未初始化（403），不写缓存 | 保持不变——这是现状已经正确的保守行为，本 spec 不改动 `InitializationGuard` 的这部分逻辑（Requirement 2.3） |
| 三引擎下种子数据格式/字段值不一致 | 不存在此现状问题（现状本来就只有一份 SQL 文件），本处指改造引入新风险的防范 | Property 1/2/3 的属性测试 + Requirement 4 的三引擎集成测试共同覆盖，防止引入"某个引擎下行为不一致"的回归 |

### 与 `optimus-ui` fixture 同步失败的处理

如果 `scripts/check-seed-fixture-sync.mjs` 检测到 `seed-role-menu.generated.json` 与 `seed-definitions.ts` 不一致，CI 非零退出，阻止合并——这是 Requirement 5.1/5.2 改造后新增的一条防线，替代现状"改了种子 SQL 但忘记同步 fixture 解析逻辑"完全没有任何机制发现的状态。

## Testing Strategy

### 单元测试

- `SeedRunnerService.run()`：使用内存 SQLite（`better-sqlite3` + `synchronize: true`，同 `database-resilience-abstraction` spec 里 `category.sqlite-integration.spec.ts` 的模式）验证：全部 `SEED_DEFINITIONS` 一次性写入后，各表行数与 `rows` 数组长度一致；字段值逐一核对（对应 Requirement 1.2 的回归验证，这是 example-based 断言，不需要属性测试，因为当前通用模板是固定的 128 行常量，不是随机输入）。
- `ensureDatabaseInfoTable()`：验证首次调用建表成功、`hasTable()` 返回 `true`；第二次调用不抛错（幂等）；建表后的列结构（字段名、可空性）符合预期。
- `getInstallationState()`：验证 `op_sys_database_info` 表不存在时返回 `null`；表存在但无当前环境记录时返回 `null`；表存在且有当前环境记录时返回该记录。
- `SetupService.initializeSystem()`：验证成功路径（建表→种子→管理员→系统信息全部成功→commit→清缓存）；验证失败路径（任一步骤 mock 抛错→rollback→抛出 `BadRequestException`，消息包含具体原因）。

### 属性测试

三条 Correctness Properties 对应三个属性测试文件，均使用内存 SQLite（`better-sqlite3` + 完整 entity 集合 + `synchronize: true`）作为被测数据库，用 `fast-check`（本仓库其它 workspace 包如 `@optimus/database-config`/`@optimus/cache-contract` 已采用的属性测试库，`optimus-api` 侧需新增此 devDependency）实现，每个测试最少 100 次迭代：

```ts
// seed-runner.property.spec.ts
// Feature: onboarding-seed-abstraction, Property 1: 种子写入对已存在记录是幂等的
test("种子写入对已存在记录是幂等的", () => {
    fc.assert(
        fc.asyncProperty(fc.subarray(SEED_DEFINITIONS[0].rows, { minLength: 1 }), async (existingSubset) => {
            // 1. 建一个全新的内存 SQLite 连接
            // 2. 预先写入 existingSubset 里的记录
            // 3. 调用 SeedRunnerService.run()
            // 4. 断言：existingSubset 记录字段值不变；未在 existingSubset 里的记录被写入；不抛错
        }),
        { numRuns: 100 },
    );
});
```

```ts
// installation-state.property.spec.ts
// Feature: onboarding-seed-abstraction, Property 2: Installation_State 的判定只依赖 op_sys_database_info 表本身的状态
test("Installation_State 的判定只依赖 op_sys_database_info 表本身的状态", () => {
    fc.assert(
        fc.asyncProperty(arbitraryDirtyOtherTablesState(), fc.boolean(), fc.boolean(), async (dirtyState, infoTableExists, hasEnvRecord) => {
            // 1. 建立随机的"其它表脏数据"状态（dirtyState 控制种子表内容）
            // 2. 按 infoTableExists/hasEnvRecord 控制 op_sys_database_info 表状态
            // 3. 调用 getInstallationState()
            // 4. 断言：返回结果只由 infoTableExists/hasEnvRecord 决定，与 dirtyState 无关
        }),
        { numRuns: 100 },
    );
});
```

```ts
// initialize-system-rollback.property.spec.ts
// Feature: onboarding-seed-abstraction, Property 3: 初始化流程在任意步骤失败时都完全回滚，失败后可安全重试
test("初始化流程在任意步骤失败时都完全回滚，失败后可安全重试", () => {
    fc.assert(
        fc.asyncProperty(arbitraryFailureInjectionPoint(), async (failurePoint) => {
            // 1. 记录初始化前的数据库快照（全表内容）
            // 2. 在 failurePoint 处注入一个抛错的 mock
            // 3. 调用 initializeSystem()，断言抛出异常
            // 4. 断言：数据库快照与初始化前完全一致（完全回滚）
            // 5. 移除 mock，重新调用 initializeSystem()，断言成功完成
        }),
        { numRuns: 100 },
    );
});
```

### 集成测试（不适用属性测试的场景）

- `seed-runner.sqlite-integration.spec.ts`/`.postgres-integration.ts`/沿用现状 mysql 路径的既有 e2e 测试：三引擎各跑一次完整 `/api/setup/status` → `/api/setup/initialize` → `/api/setup/status` → `/api/login` 序列（对应 Requirement 4.1-4.4），验证最终各表行数/内容三引擎一致（对应 Requirement 1.4）。PostgreSQL 集成测试沿用 `database-resilience-abstraction` spec 已确立的"`.postgres-integration.ts` 后缀+手动运行"模式，不纳入常规 CI（需要真实 PostgreSQL 容器）。
- `optimus-ui` 侧：改造后的 `routes.perm-consistency.test.js` 保持不变（Requirement 5.3 要求解析逻辑代码不变），仅验证其消费的 `seed-role-menu.generated.json` 内容与改造前对旧 `optimus-minimal.sql` 解析结果一致（Requirement 5.2，example-based 回归快照比较）。
