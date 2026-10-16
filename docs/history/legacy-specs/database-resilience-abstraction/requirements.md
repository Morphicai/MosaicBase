# Requirements Document

## Introduction

`docs/INFRASTRUCTURE_ABSTRACTION.md` §五（开放问题 2）与 §十二把数据库抽象的
目标拆成两个独立方向：

- **(a) 多实现可切换**：MySQL/PostgreSQL/SQLite 在 TypeORM 下共用同一套
  `Repository`/`QueryBuilder` 编程模型，切换本质是配置项
- **(b) 隔离强制**：每服务独立 DB 账号/库，把"禁止跨业务 JOIN"从应用层约定
  变成物理强制

**修正（用户明确要求）：方向 (b) 曾经加回本 spec，现在又明确要求移出，
留到以后再考虑**。这条决策经过了两轮：初稿把方向 (b) 排除在外（理由是
"现在没有真实驱动场景"）；用户第一次纠正为"子应用的强隔离貌似是必须的，
否则意义不大"，于是加了 Requirement 5/6 把隔离做进本 spec；用户现在
再次纠正："隔离先不做，后面再考虑"——**本 spec 最终只交付方向 (a)**。
方向 (b) 的设计（Service_Db_Account、Table_Ownership_Map、GRANT 机制）
已经过一轮完整讨论且现状审计已经做完，不丢弃，移到本文档末尾"未来方向
（暂缓）"一节保留，等真要做的时候不需要从头重新调研。

**第二次修正（用户明确要求）：Database_Config_Factory 做成三个服务共用的
共享包，不是 optimus-api 私有代码**。初稿曾认为"现在只有 optimus-api 一个
真实消费者，提炼公共代码为时尚早"——用户指出这个判断站不住脚："直连只是
因为当前没有标准的，只是为了省资源用同一个数据库"，意思是"三个服务各自
直连数据库"这件事本身是对的（微服务里"每个服务拥有自己的数据访问"是标准
做法，不是要改成经 optimus-api 代理），**但目前每个服务的连接配置代码是
各自复制粘贴出来的，从来没有共享过**——现状审计（见下）证实了这一点，
`partner-service`/`marketing-service` 的 `app.module.ts` 里那段 TypeORM
配置和 `optimus-api` 的几乎逐字重复，且已经因为复制粘贴产生了真实的漂移
（见下方 marketing-service 缺失 keepalive 配置那条）。这正是
`docs/INFRASTRUCTURE_ABSTRACTION.md` 通篇在解决的同一类问题（"6 处重复的
限频 Map"是这个模式在另一个能力上的表现），不应该被这次的数据库抽象漏掉。

### 现状盘点（2026-09-16 审计，落地前必须确认这些数字没有过期）

- `optimus-api`/`partner-service`/`marketing-service` 三处 `app.module.ts`
  都硬编码 `type: "mysql"` 字面量，没有任何抽象层
- `optimus-api` 的 28 个 entity 里有 47 处 MySQL 专属列类型使用：
  JSON（23 处）、ENUM（10 处）、TINYINT（6 处）、DATETIME 精度（8 处）
- 种子数据（`packages/optimus-api/db/*.sql`）是纯 MySQL 语法
  （`AUTO_INCREMENT`/`ENGINE=InnoDB`/`CURRENT_TIMESTAMP(6)` 等），没有走
  TypeORM 引擎无关的迁移 API
- `app.module.ts` 里 `TypeOrmModuleOptions` 的 `extra` 段（`enableKeepAlive`/
  `connectionLimit`/`keepAliveInitialDelay`）是 mysql2 驱动专属配置项，对
  PostgreSQL/SQLite 驱动无意义甚至会报错——这是"配置项要按 engine 分支"而
  不是"简单合并对象"的直接证据
- **复制粘贴已经产生真实漂移**：`optimus-api`/`partner-service` 都手写了
  同一段 `extra.enableKeepAlive`/`connectionLimit`/`keepAliveInitialDelay`
  配置（注释都写着"和 optimus-api 同款注释"，承认是复制来的），但
  `marketing-service` 的 `app.module.ts` **完全没有**这段配置——如果
  marketing-service 也会遇到同样的 Docker/OrbStack 端口转发闲置连接被
  静默掐断的问题（大概率会，因为它连的是同一个容器化 MySQL），它现在就是
  在没有这个已知必要的兜底措施下裸跑。这是"配置代码从未真正共享，只是
  复制"这件事已经造成的真实后果，不是假设风险
> 隔离相关的现状审计（表所有权分离情况）移到了本文档末尾"未来方向（暂缓）"
> 一节保留，不在这里重复——本 spec 现在不做隔离，这份审计留给以后真的做
> 隔离时直接用，不需要重新调研。

### 范围

- **Database_Config_Factory 是三个服务共用的独立 workspace 包
  （`@optimus/database-config`），不是 optimus-api 私有代码**——三个服务
  各自的 `app.module.ts` 都改成调用同一份共享工厂，取代现状各自复制粘贴
  的 TypeORM 配置对象。这条不等于"三个服务因此就要真的切到 PostgreSQL/
  SQLite"，只是三个服务从此拿到的是**同一套、维护在一处**的配置组装逻辑，
  不再各自维护一份容易漂移的复制品（现状 marketing-service 缺 keepalive
  配置就是复制模式已经产生的真实 bug）
- **方向 (a) 多实现可切换的验证范围只覆盖 `optimus-api`**：PostgreSQL 与
  SQLite 两个新实现，在 `optimus-api` 上做端到端验证（Requirement 4）。
  MySQL 仍是生产环境默认。`partner-service`/`marketing-service` 因为消费
  了同一个共享工厂，技术上也具备切引擎的能力，但本 spec 不要求它们真的
  切换/验证——它们各自的业务代码/entity 是否兼容 PostgreSQL/SQLite 需要
  它们自己按需验证，不在本 spec 的自动化验证范围内（否则相当于连带审计
  两个子应用的全部 entity，超出本次工作量）
- **方向 (b) 隔离强制——本 spec 不做，移到"未来方向（暂缓）"**：三个服务
  现在仍然共用同一个 `root` 账号，本 spec 交付之后这一点不变。设计和现状
  审计已经做完并保留在文档末尾，等以后真要做时可以直接从那里接着走，
  不需要重新讨论方案

## Glossary

- **Database_Provider**: 配置项的取值类型，标识当前生效哪个数据库引擎，
  取值为 `"mysql"`、`"postgresql"` 或 `"sqlite"`
- **Database_Config_Factory**: 根据 `Database_Provider` 组装出对应
  `TypeOrmModuleOptions` 的组件，发布为独立 workspace 包
  `@optimus/database-config`，供 `optimus-api`/`partner-service`/
  `marketing-service` 三个服务共同消费——注意这里只共享"怎么组装配置"这段
  代码，不是共享"同一个运行中的数据库连接实例"：每个服务仍然各自建立自己
  独立的 TypeORM 连接（这是微服务里"每个服务拥有自己的数据访问"的正常做法，
  本 spec 不改变这一点），只是配置组装逻辑从三份复制粘贴收敛成一份共享代码
- **Portable_Column_Type**: TypeORM 提供的、跨引擎行为一致的列类型伪类型
  （`simple-json`、`simple-enum`、`simple-array`）——底层按纯文本/字符串
  序列化存储，不依赖数据库原生的 JSON/ENUM 类型支持。三种引擎（MySQL/
  PostgreSQL/SQLite）均支持，是同一套改造同时解决三引擎兼容性的关键
- **Sqlite_File_Path**: SQLite 数据库文件在磁盘上的路径，或特殊值
  `:memory:`（进程内临时库，进程退出即清空，供自动化测试用）
- **Column_Compatibility_Audit**: 对现有 28 个 entity 里使用了 MySQL 专属
  列类型的字段，逐一判定"改成 Portable_Column_Type 后是否需要数据迁移、
  是否有查询层面的功能损失"的审计过程

> `Service_Db_Account`/`Table_Ownership_Map`/`Service_Sqlite_File` 这三个
> 隔离相关的概念定义移到了"未来方向（暂缓）"一节，本 spec 当前范围不涉及。

## Requirements

### Requirement 1：Database_Config_Factory 按引擎分支组装配置（optimus-api）

**User Story:** 作为 optimus-api 的运维/开发者，我希望通过一个环境变量切换
数据库引擎，而不需要理解或修改 TypeORM 的具体配置细节。

#### Acceptance Criteria

1. WHEN `DATABASE_PROVIDER` 环境变量为 `"mysql"` 或未设置 THEN
   Database_Config_Factory SHALL 返回当前 `app.module.ts` 里已有的、包含
   连接池/keepalive/Sentry logger 等 mysql2 专属配置的 `TypeOrmModuleOptions`
   ——现状行为必须逐字保留，不能在重构过程中丢失任何一条现有调优参数
2. WHEN `DATABASE_PROVIDER` 环境变量为 `"postgresql"` THEN
   Database_Config_Factory SHALL 返回一份不包含任何 mysql2 专属 `extra`
   配置项的 `TypeOrmModuleOptions`，连接参数取自 `POSTGRES_HOST`/
   `POSTGRES_PORT`/`POSTGRES_USERNAME`/`POSTGRES_PASSWORD`/`POSTGRES_DATABASE`
3. WHEN `DATABASE_PROVIDER` 环境变量为 `"sqlite"` THEN Database_Config_Factory
   SHALL 返回一份不包含任何 mysql2 专属 `extra` 配置项的 `TypeOrmModuleOptions`
   ，`database` 字段取自 `SQLITE_DATABASE_PATH` 环境变量（未设置时使用平台
   默认路径）
4. IF `DATABASE_PROVIDER` 取值不属于 `"mysql"`/`"postgresql"`/`"sqlite"` 之一
   THEN Database_Config_Factory SHALL 记录一条警告日志并回退到 `"mysql"`
   （现状默认行为），不能让应用无法启动
5. WHEN 引擎为 `"sqlite"` THEN Database_Config_Factory SHALL 把
   `synchronize` 设为 `true`（不读 `DB_SYNCHRONIZE` 环境变量）——SQLite 的
   预期用途是开发/测试场景下的一次性文件库，CLAUDE.md"永远不要设
   synchronize=true"这条规则的适用前提是"MySQL 生产数据"，不适用于这个
   场景；这一条要在设计文档里显式写清楚，避免被误读成推翻了 CLAUDE.md 的规则
6. WHEN 引擎为 `"postgresql"` THEN `synchronize` SHALL 遵循与 mysql 分支
   相同的 `DB_SYNCHRONIZE` 环境变量读取逻辑（PostgreSQL 场景下预期用于真实
   环境评估，不是一次性文件库，不能像 sqlite 分支一样固定为 true）
7. WHILE 引擎为 `"mysql"` 或 `"postgresql"` THE Database_Config_Factory
   SHALL 使用调用方通过 `DatabaseConfigOptions.synchronize` 参数显式传入
   的值作为 `synchronize` 的取值，不读取任何环境变量或 YAML 配置来自行
   决定这个值——决定 `synchronize` 取值（例如按 `DB_SYNCHRONIZE` 环境变量
   解析）的逻辑属于调用方（各服务的 `app.module.ts`）职责，不属于
   Database_Config_Factory 职责，因为三个服务现状对这个值的决策逻辑完全
   不同（optimus-api 按环境变量+环境区分默认值，partner-service/
   marketing-service 硬编码 false），共享包假设一个通用逻辑会导致迁移后
   行为回归。本条不影响 Requirement 1.5 中 sqlite 分支固定为 `true` 的
   例外——sqlite 分支不接受调用方传入的 `synchronize` 值，始终强制为
   `true`，两条互不矛盾：1.5 是 sqlite 场景本身特性决定的唯一例外，1.7
   约束的是 mysql/postgresql 分支下调用方与工厂之间的职责边界
8. IF 调用方在引擎为 `"mysql"` 或 `"postgresql"` 时未传入 `synchronize`
   参数 THEN Database_Config_Factory SHALL 将 `synchronize` 默认设为
   `false`——这是最安全的默认值，强制要求关心 schema 自动同步的调用方
   显式声明该值，避免"忘了传就意外变成 true"

### Requirement 2：现有 28 个 entity 在三种引擎下行为一致

**User Story:** 作为业务代码的调用方，我希望不管当前生效的是 MySQL、
PostgreSQL 还是 SQLite，同一段 Repository/QueryBuilder 代码的行为完全一致。

#### Acceptance Criteria

1. WHEN 一个 entity 字段当前声明为 MySQL 原生 `json` 类型 THEN 该字段
   SHALL 改用 `Portable_Column_Type`（`simple-json`），使得同一份写入/读取
   代码在三种引擎下都能正确序列化/反序列化
2. WHEN 一个 entity 字段当前声明为 MySQL 原生 `enum` 类型 THEN 该字段
   SHALL 改用 `Portable_Column_Type`（`simple-enum`），保留原有的取值集合
   校验行为
3. WHEN 一个 entity 字段当前声明为 `tinyint`（用作布尔标志位）THEN 该字段
   SHALL 改用 TypeORM 的 `boolean` 类型，三种引擎均原生支持
4. IF 某个 entity 字段的列类型变更（json→simple-json 等）会改变该字段在
   MySQL 生产库里已有数据的物理存储格式 THEN 变更 SHALL 先经过
   Column_Compatibility_Audit 判定是否需要数据迁移脚本，不能在没有判定的
   情况下直接改 entity 定义然后指望 `synchronize`/手工 ALTER 自动兼容旧数据
5. WHERE 某个 entity 字段的兼容性判定结果是"高风险/需要专门迁移方案"
   （Column_Compatibility_Audit 的产出）THE 该字段 SHALL 被记录在案并明确
   排除出本 spec 的自动化范围，作为一个待跟进事项交给用户确认处理时机，
   不能被静默跳过或强行处理

### Requirement 3：切换引擎不需要改业务代码

**User Story:** 作为业务模块的开发者，我希望切换 `DATABASE_PROVIDER` 只需要
改环境变量，不需要碰任何 Service/Controller/Repository 调用代码。

#### Acceptance Criteria

1. WHEN `DATABASE_PROVIDER` 在 `mysql`/`postgresql`/`sqlite` 之间切换 THEN
   现有全部 Service 层对 `Repository<T>`/`QueryBuilder` 的调用代码
   SHALL 不需要任何修改即可正常工作
2. IF 某个现有查询用到了 MySQL 专属 SQL 函数或语法（原生 SQL 片段、
   MySQL 专属聚合函数等）THEN 该查询 SHALL 被识别并记录为"仅 MySQL 下验证
   过、其它引擎下行为未知/需要单独验证"的清单项，不能被本 spec 悄悄标记为
   "已兼容"

### Requirement 4：SQLite/PostgreSQL 下应用可独立启动、可运行核心验证

**User Story:** 作为本地开发者，我希望不启动 Docker/MySQL 容器就能跑起
optimus-api 并执行一次基础的读写验证；作为评估 PostgreSQL 的团队成员，我
希望有一份可信的验证证明 optimus-api 在 PostgreSQL 下确实能跑。

#### Acceptance Criteria

1. WHEN `DATABASE_PROVIDER=sqlite` 且 `SQLITE_DATABASE_PATH` 指向一个不存在
   的文件路径 THEN 应用启动时 SHALL 自动创建该文件与全部表结构（依赖
   Requirement 1.5 的 `synchronize: true`），不需要任何手工 SQL 导入步骤
2. WHEN `SQLITE_DATABASE_PATH` 设为 `:memory:` THEN 应用 SHALL 使用进程内
   临时库启动，供自动化测试或一次性验证使用
3. WHEN 应用在 SQLite 模式下完成启动 THEN 一次覆盖"新建记录 → 按主键读取 →
   更新 → 删除"的端到端验证（覆盖至少一个使用了 Portable_Column_Type 字段
   的 entity）SHALL 通过
4. WHEN 应用在 PostgreSQL 模式下（真实 PostgreSQL 实例，可用 Docker 起一个
   临时实例做验证）完成启动 THEN 同样的"新建 → 读取 → 更新 → 删除"验证
   SHALL 通过，且需要额外验证 Requirement 1.6 的 `synchronize` 行为符合
   PostgreSQL 场景下的预期（不强制为 true）

### Requirement 5：三个服务共用同一个 Database_Config_Factory，不各自复制

**User Story:** 作为平台的维护者，我希望"数据库连接配置怎么组装"这段逻辑
只存在一处，不要三个服务各自维护一份容易漂移的复制品——现状审计已经证明
这种复制会真的漂移（marketing-service 缺失 keepalive 配置）。

#### Acceptance Criteria

1. Database_Config_Factory SHALL 发布为独立 workspace 包
   （`@optimus/database-config`），不是 `optimus-api` 内部私有代码
2. WHEN `optimus-api`/`partner-service`/`marketing-service` 各自的
   `app.module.ts` 需要组装 `TypeOrmModuleOptions` THEN 三者 SHALL 全部
   调用同一个 `createDatabaseConfig()` 函数，不再各自手写重复的连接池/
   keepalive 配置对象字面量
3. WHERE 某个服务需要传入自己专属的部分（如 `entities` 数组必须是各自的
   本地路径、`optimus-api` 需要 `SentryTypeOrmLogger` 而其它两个服务不需要、
   `synchronize` 的值三个服务现状决策逻辑完全不同——optimus-api 按环境
   变量+环境区分默认值解析，partner-service/marketing-service 硬编码
   false）THE `createDatabaseConfig()` SHALL 接受一个显式的调用方参数
   （至少包含 `entities`，可选 `logger`/`synchronize` 等）来传入这些专属
   部分，不能把这些专属逻辑也硬编码进共享包内部（那样共享包就变成"专为
   optimus-api 设计、其它服务将就用"，不是真正通用）
4. WHEN 迁移完成后 THEN `marketing-service` SHALL 和
   `optimus-api`/`partner-service` 一样带有 `enableKeepAlive`/
   `connectionLimit`/`keepAliveInitialDelay` 这组连接池调优——这是本次
   顺带修掉的一个真实缺口（现状审计发现的漂移），不是新增功能
5. IF 三个服务在迁移前后对同一个 `DATABASE_PROVIDER`（现状即 `mysql`）的
   连接行为有任何不同 THEN 视为回归，本 spec SHALL 要求逐服务重新起真实
   进程验证行为不变，不能只验证 `optimus-api` 一个服务就认为完成——本条
   明确包含以下具体历史事实作为验收依据：迁移前 `partner-service`/
   `marketing-service` 的 `synchronize` 硬编码为 `false`，迁移后必须继续
   显式传入 `false`，不能因为共享包内部逻辑变化（如 Requirement 1.7/1.8
   规定的调用方职责划分或默认值行为）导致这个值意外变成其它值

### Requirement 6：新增一方服务必须使用共享工厂，不是"这次做了、以后随意"

**User Story:** 作为平台架构的维护者，我希望以后新拆一个共享平台数据库的
一方服务时，"怎么装配 TypeORM 配置"这件事有唯一标准做法，不需要重新发明，
重蹈 marketing-service 复制粘贴漏掉 keepalive 配置的覆辙。

**范围说明**：本条只覆盖"用共享工厂装配配置"这一半范式。原本设计里
还有"新服务必须建自己的 Service_Db_Account"那一半，随方向 (b) 一起移到
"未来方向（暂缓）"——账号隔离机制本身还没做，没有账号体系可以要求新服务
遵循，等方向 (b) 真正实施后再把"新服务必须建账号"这条加回来。

#### Acceptance Criteria

1. WHEN 新增一个共享平台数据库（`optimus` 库）的一方服务 THEN 该服务
   SHALL 通过 `@optimus/database-config` 的 `createDatabaseConfig()` 组装
   `TypeOrmModuleOptions`，不允许手写等价的 mysql 配置对象字面量
2. WHERE 本条与 `docs/THIRD_PARTY_ONBOARDING.md` 的关系 THE 本条 SHALL 只
   适用于**一方服务**（活在本 monorepo、和 optimus-api 共用数据库实例的
   服务）——三方/外包服务的规则是完全相反的方向且已经存在、本 spec 不改：
   `docs/THIRD_PARTY_ONBOARDING.md` §四已经是硬约束，"三方服务必须用自己
   独立的数据库实例，不共用 `optimus` 库、不共用实例"。两条规则对象不同、
   方向相反，不要混着理解
3. IF `scripts/check-sdk-usage.mjs`（已有的架构约束检查，目前覆盖"裸写
   HTTP 调平台接口"等场景）要扩展一条新规则来机械化检查本 Requirement 1
   （检测新服务的 `app.module.ts` 里出现裸 `type: "mysql"` 字面量而不是
   `createDatabaseConfig()` 调用）THEN 这是**建议项**，不是本 spec 的
   硬性交付物——先靠 code review 落地这条约定，机械化检查作为后续加固

## 已知不在本 spec 范围内（供设计阶段参考，避免范围蔓延）

- **方向 (b) 隔离强制的完整设计**（Service_Db_Account、Table_Ownership_Map、
  GRANT 机制、SQLite 独立文件隔离、新服务必须建账号）——已经过完整讨论和
  现状审计，移到本文档末尾"未来方向（暂缓）"一节保留，不删除
- **验证** `partner-service`/`marketing-service` 真的能切换到 PostgreSQL/
  SQLite 并正常工作——它们因为消费同一个共享工厂，技术上具备这个能力
  （Requirement 5），但本 spec 不对它们的 entity 做兼容性审计、不端到端
  验证它们在非 MySQL 引擎下的行为，这部分验证工作量留给它们自己团队按需
  发起
- 引擎无关的 TypeORM 迁移 API 改造（现状仍是 MySQL 专属 raw SQL 种子文件，
  本 spec 不动这条——SQLite 走 `synchronize: true` 自建表结构，不依赖种子
  SQL 文件；PostgreSQL 场景下的 schema 初始化方式是 Open Question，见
  design.md）
- 生产环境切换到 SQLite（SQLite 的目标场景明确是开发/测试/演示，不是替代
  生产 MySQL 部署）
- 生产环境是否真的切换到 PostgreSQL 是一个独立的、更大的运维决策（涉及
  数据迁移、备份策略变更等），本 spec 只负责"代码/配置层面支持"，不负责
  "生产环境真的切换过去"

## 未来方向（暂缓）：隔离强制（方向 b）

用户明确要求本轮不做，留到以后再考虑。以下是已经过讨论、保留供未来直接
使用的设计——不需要重新调研，直接从这里接着走。

### 现状审计（隔离相关部分，2026-09-16）

`partner-service`/`marketing-service` 目前和 `optimus-api` 共用同一个
MySQL 实例、同一个 `optimus` 库、同一个 `root` 账号，没有任何 GRANT 限制。
但两个子应用各自的 TypeORM `entities` glob
（`${__dirname}/**/*.entity{.ts,.js}`）只加载**自己 src 目录下的 entity
文件**，且逐一 grep 确认两个子应用的业务代码里**没有任何一处**直接引用
对方或 optimus-api 核心表名（`op_sys_user`/`op_sys_role` 等）——即代码
层面早已按"每个服务只碰自己的表"这条约定在写，只是数据库权限层面从未
真正强制过。这是一个好消息：物理隔离不需要先做痛苦的数据/schema 迁移，
现有的表所有权划分已经是干净的、可以直接拿来定义 GRANT 范围的边界：

| 服务 | 拥有的表 |
|---|---|
| `partner-service` | `op_biz_partner_channel`、`op_biz_partner_admin_log`、`op_biz_partner_hierarchy`、`op_biz_partner_profile`、`op_biz_task_completion_log`、`op_biz_external_task_submission` |
| `marketing-service` | `op_biz_appointment`、`op_biz_activity`、`op_biz_reward_claim_record` |
| `optimus-api` | 其余全部表（`op_sys_*` 全部 + 未被上述两个子应用列表覆盖的 `op_biz_*`） |

### 概念定义

- **Service_Db_Account**: 一个服务专属的数据库账号（MySQL/PostgreSQL 用户），
  权限被 GRANT 限定在该服务拥有的表集合内，取代现状"全部服务共用 root"
- **Table_Ownership_Map**: 表名到"拥有该表的服务"的映射，来自现有代码里
  entity 的实际归属，是划定 Service_Db_Account 的 GRANT 范围的依据
- **Service_Sqlite_File**: SQLite 场景下的隔离机制——不是靠账号权限（SQLite
  没有这个概念），而是每个服务分配自己独立的 `.sqlite` 文件，物理上不共享
  同一个文件即天然隔离

### 保留的验收标准草案（未来实施时的起点，不是当前生效的 Requirement）

1. 部署/初始化环境时，为 `optimus-api`/`partner-service`/`marketing-service`
   各自创建一个 Service_Db_Account，不再共用 `root` 账号
2. 子应用账号的 GRANT 严格限定为 Table_Ownership_Map 中划归该服务的表集合；
   `optimus-api` 保留数据库级通配 GRANT（不收紧，它是平台基座）
3. 子应用的 Service_Db_Account 尝试查询任何不属于自己的表时，数据库层面
   直接拒绝——且必须有真实连接该账号发起查询并断言失败的自动化验证
   （`verify-db-isolation.mjs`），不能只做配置审查
4. SQLite 场景下，隔离靠"一个服务一个独立文件"，不共享同一个 `.sqlite`
5. 账号密码全部走环境变量（`OPTIMUS_API_DB_PASSWORD`/
   `PARTNER_SERVICE_DB_PASSWORD`/`MARKETING_SERVICE_DB_PASSWORD`），账号
   创建走脚本（`setup-db-isolation.mjs`）不是提交进版本库的 `.sql` 种子
   文件——参照 `scripts/dev-seed-role-account.mjs` 的既有原则："种子文件
   要进仓库，而账号密码不该进仓库"
6. 新增一方服务时必须同步在 `setup-db-isolation.mjs` 里补一个新账号和
   对应 GRANT，不允许继续共用任何已有服务的账号

### 触发条件（写下来，避免以后重新讨论要从头来一遍）

- 出现真实的安全事件或审计要求，需要证明"子应用之间物理隔离"，而不只是
  代码约定；或
- 某个子应用的代码曾经、或即将被证明"写错查询碰了别人的表"（`check-
  sdk-usage.mjs` 现有的"跨业务域 `@InjectRepository`"规则是静态检查，
  抓不住原生 SQL 越权查询，这类事故如果真的发生，是重新拾起本方向最直接
  的理由）；或
- 团队主动决定"现在就要补上这块安全加固"，不需要等到出事
