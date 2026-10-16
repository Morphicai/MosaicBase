# Requirements Document

## Introduction

`database-resilience-abstraction`（Spec 5）交付了"三个服务能在
SQLite/PostgreSQL/MySQL 下真正启动"这条能力，但用户随后要求验证"种子数据/
系统初始化在 SQLite 下是否也正常工作"时，发现 `optimus-api` 的系统安装向导
（`/api/setup/status` + `/api/setup/initialize`）在 SQLite 下完全跑不通，
报 `500 SqliteError: no such savepoint: typeorm_1`。

排查后发现的不是一个孤立 bug，是一个此前从未被拍板过的架构缺口：仓库里
同时存在**三套互相矛盾、都不完整的初始化心智模型**：

1. **模型 A（CLAUDE.md 记录的"官方"路径）**：新环境手动把
   `db/optimus-minimal.sql`（纯 MySQL 语法）导入数据库，`DB_SYNCHRONIZE`
   永远 `false`，后续变更靠 migration。这是文档层面唯一被反复强调的路径。
2. **模型 B（代码里实际存在的"自动化安装向导"）**：`/api/setup/status` +
   `/api/setup/initialize`，配套 `optimus-ui` 专门的 `/setup` 页面。它读取
   的种子文件与模型 A 是**同一份** `optimus-minimal.sql`，本质是模型 A 的
   自动化包装，从未针对非 MySQL 场景验证过。`executeSeedData()`
   （`packages/optimus-api/src/shared/database/database-initializer.service.ts`）
   把该文件按分号切分成一条条语句直接执行，遇错只 `logger.warn` 后继续下
   一条——这个"警告后继续"的设计在 SQLite 下把 61/64 条语句的真实失败全部
   吞掉，日志显示"执行完成"，但角色/管理员表实际全部为空，随后
   `createAdminUser()` 查不到角色，异常沿调用链传播到
   `recordInitializationInfo()`（同样是 MySQL 专属 SQL），触发对一个从未
   成功建立的 SAVEPOINT 做 ROLLBACK，最终以 `no such savepoint` 这种最难
   看的方式把整个请求炸成 500。`DatabaseStartupService.onModuleInit()` 曾
   经尝试在应用启动时自动跑这条路径，因为"种子数据有问题"被禁用，说明这条
   路径连在 MySQL 下都不被完全信任。
3. **模型 C（`partner-service`/`marketing-service` 的模式）**：完全没有
   种子数据概念，纯靠 `synchronize: true` 自动建表，管理员账号/角色这些
   概念也不归它们管——它们依赖 optimus-api 先完成模型 A/B 的初始化。

用户已经拍板：**选择方向 B——安装向导（`/api/setup/*`）是 onboarding 的
目标形态，种子数据要改造成引擎无关（不用 raw SQL 文件，改成 TypeORM
编程式 seed）**，让"全新环境走安装向导完成初始化"这件事对 MySQL/
PostgreSQL/SQLite 都成立。这个决策参考了 Ghost/Directus/Strapi/Django/
Rails 等成熟产品的共识做法（详见下方"业界共识依据"），不是凭空设计。

> **当前基线说明（2026-09-24）**：下方“现状盘点（2026-09-17）”中的 9 表/94 行
> 等数字描述的是本 spec 创建时的历史输入，不是当前模板断言。当前干净安装模板为
> 10 张通用系统表、128 行，另在同一 TypeORM setup 事务中解析无凭据的 Auth baseline；
> 具体数值以 `seed-definitions.ts` 与其测试为准。

### 业界共识依据（决策参考，非本 spec 的验收标准本身）

调研了 Ghost、Directus、WordPress、Strapi、n8n、Django、Rails 七个产品的
onboarding/种子数据实现，发现四条一致规律：

1. **没有一个支持多引擎的成熟产品用"裸 SQL 文件、逐条执行、失败后继续"
   的方式做种子/初始化**。Ghost 用 `knex-migrator`、Directus 用 knex 的
   schema builder（表结构定义成引擎无关的 YAML 描述）、Django/Rails 用
   ORM 编程式建数据——SQL 字符串从未跨引擎复用。
2. **"是否已安装"是一个显式、集中的单点判定**，不是靠某条语句执行成功与否
   反推。Directus 的 `isInstalled()` 只查一张系统表是否存在，决定"整段跑
   or 整段跳过"，没有中间态。
3. **初始化失败必须 fail-fast + 事务回滚，不能"警告后继续"**。所有调研到
   的产品都是"一步失败，整个初始化失败，用户看到明确错误，可以重试"。
4. **管理员账号创建是独立于种子数据的显式步骤**，很多产品同时支持 Web
   表单路径与环境变量非交互路径（Django `--noinput` + `DJANGO_SUPERUSER_*`、
   Directus `ADMIN_EMAIL`/`ADMIN_PASSWORD`）。

### 现状盘点（2026-09-17 审计，落地前必须确认这些数字没有过期）

- `db/optimus-minimal.sql` 共 956 行，31 条 `CREATE TABLE`，29 条
  `INSERT IGNORE INTO`（覆盖 9 张表：`op_sys_document` 5 条、
  `op_sys_role_menu` 11 条、`op_sys_role` 3 条、`op_sys_dictionary_collection`
  3 条、`op_sys_dictionary` 2 条、`op_sys_document_perm` 2 条、
  `op_sys_category`/`op_sys_article`/`op_sys_article_version` 各 1 条）。
  真实数据量很小，编程式改写的工作量可控。
- `op_sys_user`/`op_sys_user_role` 两张表在种子文件里是**空的**——种子
  从不预置任何用户，管理员账号完全由 `/api/setup/initialize` 在请求时
  创建（`test/README.md` 已经记录了这个设计："以前那三个账号（admin/
  operator/user）已经被有意去掉了"）。这意味着本 spec 的改造范围里，
  "种子数据"和"管理员账号创建"本来就是两条独立代码路径，不需要额外拆分。
- `packages/optimus-api/db/` 目录下还有 17 个其它 `.sql` 文件
  （`agent_seed.sql`/`form_tables.sql`/`service_ops_tables.sql`/
  `simple_json_migration_20260917.sql` 等），它们是历史一次性迁移脚本，
  **不是**种子数据的一部分，只有 `optimus-minimal.sql` 被
  `DatabaseInitializerService` 在运行时读取执行（另有 2 个文件被
  `form_tables.sql`/`task_completion_log_table.sql` 在 README 里提及但
  代码没有实际引用它们，纯文档记录）。
- **关键影响面（此前未被发现）**：`optimus-ui` 有一个跨前后端一致性测试
  `src/constants/routes.perm-consistency.test.js`，其数据来源
  `__fixtures__/seedRoles.js`/`__fixtures__/backendCodes.js` **直接用
  正则表达式解析 `packages/optimus-api/db/*.sql` 目录下全部 `.sql` 文件**，
  从 `INSERT INTO op_sys_role`/`op_sys_role_menu`/`op_sys_service_registry`
  语句里抠出角色/权限码映射，用来断言"种子里配的角色权限"和"前端菜单
  可达性 + 后端接口权限声明"三者一致。这个 fixture 自己的代码注释已经
  警告过："哪天有人加了删除语句，这里必须跟着改——否则算出来的码集合会
  比实际多，断言就会假绿"；如果种子数据改成 TypeORM 编程式而不再是
  `db/*.sql` 里的 `INSERT` 语句，这个 fixture 会解析出空结果，测试**不会
  报错，会静默变成永远绿的摆设**——这正是它自己的注释预警过的失效模式，
  必须在本 spec 里正面处理，不能被动等它某天被发现失效。
- `INITIALIZATION_GUARD.md`/`test/README.md`/`packages/marketing-service/
  src/business/appointment/README.md`/`DICTIONARY_API.md` 四份文档明确
  描述了当前基于 `optimus-minimal.sql` 的行为，改造后需要同步更新，避免
  文档描述与代码脱节。
- e2e 测试基建（`test/utils/database-test.helper.ts`）里的
  `initializeWithSeedData()`/`resetDatabase()` 同样是"读 SQL 文件、按分号
  切分、逐条 `connection.query()`"的实现，与生产路径
  `DatabaseInitializerService.executeSeedData()` 是两套独立但同构的代码，
  当前 `test/setup.ts` 的 `beforeAll` 并未实际调用
  `initializeWithSeedData()`（种子改由应用自己在 `/api/setup/initialize`
  时创建，测试侧这个方法目前是死代码路径，只被 `resetDatabase()` 保留
  作为可选工具方法）——改造时需要确认这套方法要不要一并改造或者直接删除，
  不能假设它是活跃使用中的代码而重复投入改造成本。
- 三个服务当前均以 `optimus-api` 的初始化完成为前提：`partner-service`/
  `marketing-service` 不参与种子数据/安装向导，只依赖 `synchronize: true`
  自动建表，这条现状不在本 spec 的改造范围内（对应 Requirement 6）。

### 范围

- **种子数据从 `db/optimus-minimal.sql`（MySQL 专属 SQL 文件）改造为
  TypeORM 编程式实现**（`Repository.save()`/`QueryRunner.manager` API），
  三种引擎（MySQL/PostgreSQL/SQLite）下行为一致。
- **初始化判定单点化**：新增/修正一个不依赖"种子文件里某条语句是否执行
  成功"的独立判定点，对齐业界共识（Directus 的 `isInstalled()` 模式）。
- **初始化流程改为 fail-fast + 事务回滚**：任一步骤失败，整体回滚，返回
  明确错误，不允许"警告后继续把部分失败伪装成成功"。
- **`optimus-ui` 的 `routes.perm-consistency.test.js` 及其两个 fixture
  必须同步改造**，改为消费新的种子数据源（TypeORM 编程式定义），不能让
  它们默默失效。这是本次审计新发现的强制关联项，不是可选项。
- **不改造** `partner-service`/`marketing-service`——它们现状（无种子、
  纯 `synchronize: true`）本来就是业界共识里"轻服务不需要种子"的正确
  模式，本 spec 不会给它们加上不需要的复杂度。
- **不涉及** 生产环境是否真的从 MySQL 切换到 SQLite/PostgreSQL 的运维
  决策——本 spec 只负责让安装向导在三种引擎下代码层面都能正确工作。
- **范围修正（任务 10.2 执行时发现，已与用户确认）**：`db/` 目录下 17 个
  其它 `.sql` 文件不是同质的一批——其中 `agent_seed.sql`/`form_tables.sql`/
  `i18n_tables.sql`/`perm_hardening_20260824.sql`/`service_ops_tables.sql`
  五个文件的注释明确写着"新环境安装时随 `optimus-minimal.sql` 之后执行"，
  是新环境安装流程真实依赖的一部分，不是纯历史一次性补丁。这五个文件对
  `op_sys_role_menu` 的追加 `INSERT IGNORE`（48 条记录）已经并入
  `roleMenuSeed`（`seed-definitions.ts`），因为 `routes.perm-consistency.
  test.js` 断言的是角色的**完整**持码集合，缺了这 48 条会让 27 个真实存在
  的权限码断言失败（"每个后端声明的码都至少有一个角色覆盖"）。**这五个
  文件本身的建表 DDL 与非 role_menu 的 INSERT 语句不在本次范围内**——
  只有它们对 `op_sys_role_menu` 的追加记录被纳入，其余 12 个文件（含这五
  个文件里除 role_menu 之外的部分）维持"给已存在 MySQL 生产库打补丁"的
  原判断，与"全新环境从零初始化"是两类
  不同性质的操作，混在一起处理会不必要地扩大本 spec 范围。

## Glossary

- **Seed_Definition**: 种子数据的引擎无关定义，用 TypeScript 代码（调用
  `Repository`/`QueryRunner.manager` 的 API）描述要创建的初始记录，取代
  现状的 `db/optimus-minimal.sql` 原始 SQL 文本。
- **Installation_State**: 系统当前是否已完成安装的判定结果，取值
  `installed`/`not_installed`，由单一的、显式的判定逻辑产出（不依赖种子
  执行过程中的中间状态推断）。
- **Seed_Runner**: 负责按 Seed_Definition 执行种子数据写入的组件，取代
  现状 `DatabaseInitializerService.executeSeedData()` 里"读文件、按分号
  切分、逐条执行、失败继续"的实现。
- **Fail_Fast_Initialization**: 初始化流程的执行策略——任一步骤失败，
  立即停止后续步骤并回滚已执行的变更，向调用方返回明确错误，不吞掉/
  降级任何一步的失败。
- **Seed_Consistency_Fixture**: `optimus-ui` 里依赖种子数据格式做跨端
  一致性断言的测试夹具（`seedRoles.js`/`backendCodes.js` 及消费它们的
  `routes.perm-consistency.test.js`），本 spec 改造种子数据格式时必须
  同步让它们继续从新的数据源正确解析出结果，不能让它们静默失效。

## Requirements

### Requirement 1: 种子数据改为引擎无关的 TypeORM 编程式实现

**User Story:** 作为需要在 SQLite/PostgreSQL/MySQL 下初始化系统的开发者/
运维，我希望种子数据的写入逻辑不依赖任何特定数据库引擎的 SQL 语法。

#### Acceptance Criteria

1. WHEN 系统执行种子数据初始化 THEN 该过程 SHALL 使用 TypeORM 的
   `Repository`/`QueryRunner.manager` API 完成全部数据写入，不得包含任何
   MySQL 专属 SQL 语法（`AUTO_INCREMENT`、`INSERT IGNORE`、
   `ON DUPLICATE KEY UPDATE`、`SET NAMES`、`SET FOREIGN_KEY_CHECKS`、
   `JSON_SET()`、`NOW()` 等）
2. WHEN Seed_Definition 描述现状 `optimus-minimal.sql` 中的 29 条
   `INSERT IGNORE` 语句覆盖的数据（`op_sys_role` 3 行、`op_sys_role_menu`
   11 行、`op_sys_document` 5 行、`op_sys_document_perm` 2 行、
   `op_sys_dictionary_collection` 3 行、`op_sys_dictionary` 2 行、
   `op_sys_category` 1 行、`op_sys_article` 1 行、`op_sys_article_version`
   1 行）THEN 迁移后的数据内容（字段值）SHALL 与现状逐行一致，不允许
   在改造过程中静默丢失或修改业务含义（如角色名称、权限码字符串、内置
   分类的 `code`/`name` 等）
3. IF 某条记录已存在（按现状 `INSERT IGNORE` 依赖的唯一约束判断，例如
   `op_sys_role.id`、`op_sys_document.doc_key` 唯一索引）THEN Seed_Runner
   SHALL 跳过该记录的写入并继续处理下一条，不抛出唯一约束冲突错误——
   这是对现状 `INSERT IGNORE` 幂等行为的等价保留，不是新增行为
4. WHEN 种子数据在 SQLite/PostgreSQL/MySQL 三种引擎下分别执行 THEN 执行
   结果（各表最终行数、行内容）SHALL 完全一致

### Requirement 2: 初始化状态判定单点化、不依赖种子执行中间状态

**User Story:** 作为需要判断系统是否已安装的调用方（安装向导前端、
`InitializationGuard`），我希望这个判定逻辑清晰、独立，不会因为种子数据
执行过程中的某个中间状态而产生误判。

#### Acceptance Criteria

1. WHEN 需要判断系统是否已完成安装 THEN Installation_State 的计算 SHALL
   基于一个独立、显式的判定点（现状是 `op_sys_database_info` 表是否存在
   且能查到当前环境的记录），不依赖"种子数据里某条具体语句是否执行成功"
   这类间接推断
2. IF `op_sys_database_info` 表的建表逻辑当前依赖种子文件内嵌的一条
   `CREATE TABLE` 语句（现状 `createDatabaseInfoTable()` 被注释掉、
   实际建表靠 `optimus-minimal.sql` 里内嵌语句这个脆弱耦合）THEN 本次
   改造 SHALL 让该表的创建成为一个独立、显式调用的步骤，不依赖种子数据
   文件里恰好有没有这条语句
3. WHEN Installation_State 为 `not_installed` THEN 除标记了
   `@AllowBeforeInitialization()` 的接口外，其它接口的行为 SHALL 与现状
   `InitializationGuard` 的行为保持一致（403 + `SYSTEM_NOT_INITIALIZED`）

### Requirement 3: 初始化流程 fail-fast，禁止"警告后继续"

**User Story:** 作为调用 `/api/setup/initialize` 的运维/开发者，我希望
初始化过程中任何一步失败都能得到明确、及时的错误反馈，而不是看到"初始化
成功"但实际上角色/管理员账号根本没有被正确创建。

#### Acceptance Criteria

1. WHEN Seed_Runner 执行任一条 Seed_Definition 记录的写入时遇到错误
   （不属于 Requirement 1.3 描述的"记录已存在因而跳过"这种预期情况）
   THEN 整个初始化流程 SHALL 立即停止，SHALL NOT 继续执行后续的种子数据
   写入或管理员账号创建步骤
2. WHEN 初始化流程的任一步骤（种子数据写入、管理员账号创建、系统信息
   设置）失败 THEN 已经在同一次初始化请求中执行成功的数据库变更 SHALL
   被回滚，SHALL NOT 出现"部分步骤成功、部分步骤失败"的中间状态残留在
   数据库里
3. WHEN 初始化流程因故失败 THEN 返回给调用方的错误信息 SHALL 明确指出
   失败的具体原因（如"角色数据初始化失败：<具体错误>"），不得是现状
   `no such savepoint: typeorm_1` 这种与真实错误原因无关、纯粹因为
   事务/保存点状态被破坏而产生的误导性错误
4. IF 初始化流程失败后调用方修复问题并重新调用 `/api/setup/initialize`
   THEN 该请求 SHALL 能够从 `not_installed` 状态重新开始一次完整的初始化
   （不会因为上一次失败留下的部分脏数据导致第二次也失败）——这是对
   Requirement 3.2"失败即回滚"的直接验证方式

### Requirement 4: 三种引擎下的安装向导端到端验证

**User Story:** 作为需要证明"安装向导在 SQLite/PostgreSQL 下真的能用"的
开发者，我希望有可重复执行的验证方式，而不是只靠代码审查判断可行性。

#### Acceptance Criteria

1. WHEN `DATABASE_PROVIDER=sqlite`（真实文件，非 `:memory:`）且应用首次
   启动 THEN 依次调用 `GET /api/setup/status`（确认 `isInitialized: false`）
   → `POST /api/setup/initialize`（传入账号/密码）→ 再次调用
   `GET /api/setup/status`（确认 `isInitialized: true`）SHALL 全部成功，
   且随后能用刚创建的账号密码调用 `POST /api/login` 成功登录
2. WHEN `DATABASE_PROVIDER=postgresql`（真实 PostgreSQL 实例，本地 Docker
   临时起一个）THEN 同 4.1 的完整流程 SHALL 同样全部成功
3. WHEN `DATABASE_PROVIDER=mysql`（现状默认路径）THEN 同 4.1 的完整流程
   SHALL 同样全部成功——这是回归验证，确保本次改造没有破坏现状最常用的
   路径
4. WHEN 4.1/4.2/4.3 各自完成一次完整初始化后 THEN 种子数据表
   （`op_sys_role`/`op_sys_role_menu`/`op_sys_document`/
   `op_sys_document_perm`/`op_sys_dictionary_collection`/
   `op_sys_dictionary`/`op_sys_category`/`op_sys_article`/
   `op_sys_article_version`）的行数与内容 SHALL 三种引擎下一致（对应
   Requirement 1.4，这里是端到端层面的复核）

### Requirement 5: `optimus-ui` 的种子一致性测试同步改造，不允许静默失效

**User Story:** 作为维护 `routes.perm-consistency.test.js` 这条跨前后端
一致性断言的开发者，我希望种子数据格式改变后，这条断言仍然能对着真实的
新种子数据跑，而不是安静地变成一个永远返回空结果、永远通过的摆设。

#### Acceptance Criteria

1. WHEN Requirement 1 完成后种子数据不再以 `db/*.sql` 文件里的
   `INSERT` 语句形式存在 THEN `seedRoles.js`/`backendCodes.js` 两个
   fixture 的数据来源 SHALL 同步改为消费 Seed_Definition（新的种子数据
   源），不得继续依赖已经不存在/已经改变格式的 SQL 文本解析
2. WHEN 改造后的 `seedRoles.js` 被调用 THEN 其解析结果（角色 id 集合、
   每个角色持有的权限码集合）SHALL 与改造前对旧 `optimus-minimal.sql`
   的解析结果完全一致——这是防止"改造种子数据格式的同时不小心改变了
   种子数据内容"的回归验证，对应 Requirement 1.2 的跨端复核
3. IF 未来 Seed_Definition 内容发生变更（新增/修改角色权限映射）THEN
   `routes.perm-consistency.test.js` 及其消费的 fixture SHALL 在**不修改
   fixture 解析逻辑代码**的前提下自动反映出这个变更（即 fixture 必须继续
   保持"从事实源解析，不写死一份快照"这条现状设计原则，只是把事实源从
   SQL 文件换成 Seed_Definition）
4. IF Requirement 5.1/5.2 的改造在技术上不可行或成本过高 THEN 必须在
   设计阶段明确记录原因，并提出一个不依赖静默失效的替代方案（如显式
   `.skip()` 并附带说明、或改为读取一份显式维护的快照并加一条"快照与
   Seed_Definition 是否一致"的独立校验），不允许什么都不做直接让
   Requirement 1 的改造导致这条测试静默失效

### Requirement 6: 不改造 `partner-service`/`marketing-service` 的现状模式

**User Story:** 作为维护 `partner-service`/`marketing-service` 的开发者，
我希望本次改造不会给这两个服务引入不必要的种子数据/安装向导复杂度。

#### Acceptance Criteria

1. WHEN 本 spec 交付后 THEN `partner-service`/`marketing-service` SHALL
   继续保持现状——不引入种子数据机制，不依赖安装向导，继续靠
   `synchronize: true` 自动建表
2. WHERE `partner-service`/`marketing-service` 的业务功能依赖
   `optimus-api` 已完成初始化（例如管理员账号、角色数据）THE 这条依赖
   关系 SHALL 维持现状不变，本 spec 不改变两者的启动顺序或初始化耦合方式

## 已知不在本 spec 范围内（供设计阶段参考，避免范围蔓延）

- **`db/` 目录下其它 17 个历史一次性迁移 SQL 文件**的改造——它们是"给
  已存在生产库打补丁"场景，不属于"全新环境从零初始化"，性质不同，不在
  本 spec 范围（**例外**：其中 5 个文件对 `op_sys_role_menu` 的追加记录
  已并入 `roleMenuSeed`，详见"范围"一节的"范围修正"条目——这个例外只覆盖
  role_menu 记录本身，不覆盖这 5 个文件的建表 DDL 或其它表的 INSERT）
- **PostgreSQL 生产环境的真实迁移策略**（如何管理增量 schema 变更）——
  本 spec 的 PostgreSQL 验证（Requirement 4.2）只证明"安装向导代码层面
  在 PostgreSQL 下能跑通"，不等于"PostgreSQL 已经是生产可用的迁移方案"，
  后者是 `database-resilience-abstraction` design.md 里已经记录的独立
  Open Question
- **环境变量非交互式初始化路径**（业界共识里 Django/Directus 都支持的
  `ADMIN_EMAIL`/`ADMIN_PASSWORD` 类环境变量一键创建管理员）——这是一个
  对 Docker 一键部署场景友好的增强项，不是本次 bug 修复/架构缺口收敛的
  必需项，可以作为后续独立需求
- **`e2e` 测试基建里 `database-test.helper.ts` 的 `initializeWithSeedData()`/
  `resetDatabase()` 方法是否要删除或改造**——现状盘点已确认这是当前
  未被 `test/setup.ts` 实际调用的死代码路径，是否清理留给实施阶段按
  "顺手清理" 处理，不作为强制验收项
- **`partner-service`/`marketing-service` 未来是否也需要自己的种子数据**
  ——本 spec 明确排除（Requirement 6），如果未来这两个服务真的出现需要
  预置初始数据的场景，应该是一个独立评估的新需求，复用本 spec 交付的
  Seed_Runner 模式（如果适用），而不是自动隐含在本 spec 范围内
- **`type: "datetime"` 列类型在 PostgreSQL 下不受支持的既存缺口**——任务 9.2（PostgreSQL 集成测试）执行时发现：全仓库 20+ 处 entity字段（`OperationLogEntity.createDate`/`UserEntity.createDate`/`RoleEntity.createDate` 等）硬编码 `type: "datetime"`，TypeORM 在MySQL/SQLite 下都认这个类型别名，但 PostgreSQL 驱动不支持，会在`EntityMetadataValidator` 阶段直接抛 `DataTypeNotSupportedError`，导致任何引入完整 `AppModule`（含 `OperationLogEntity` 等）的PostgreSQL 集成测试无法启动。这本该是 `database-resilience-abstraction` spec 的列类型审计（`column-audit.md`）该覆盖的范围，但该审计只记录了 JSON/ENUM/TINYINT 三类字段，未覆盖 `datetime` 类型别名。本 spec 不修复这个问题——修复面涉及 20+ 个文件、跨越多个业务模块，超出本 spec 范围，应作为 `database-resilience-abstraction`的后续修复项处理。任务 9.2 的 PostgreSQL 集成测试代码已产出（`setup.postgres-integration.ts`），但受此既存缺口阻塞，实际运行会在 `EntityMetadataValidator` 阶段失败，不是本次改造引入的回归
- **子应用（含内置的 `partner-service`/`marketing-service`）的服务注册/manifest/install 生命周期协议**——这是 `subapp-lifecycle-protocol` spec 处理的范围：该 spec 解决"平台与子应用之间如何完成发现→注册→安装"，与本 spec"optimus-api 自己进程内的系统种子数据初始化"是两件不同性质的事，不要混为一谈。两份 spec 的边界判据是：凡是涉及 `op_sys_service_registry` 服务目录、manifest 拉取、跨进程安装调用的，都在 `subapp-lifecycle-protocol` 范围；凡是 optimus-api自己数据库里的角色/权限/字典等系统数据，都在本 spec 范围
