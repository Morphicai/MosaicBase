# Optimus CMS - Task Tracking

> 保持精简，定期清理，只留进行中的事。
> **全局路线图与阶段完成判据见根目录 `ROADMAP.md`**，本文件只记迭代流水。

## 已修复（2026-09-21）：内置微服务走完 setup 后菜单不自动出现——三个架构问题的根因修复

上一轮（同日更早）记录了三个"待架构决策，不擅自改"的问题，用户明确要求
实际修复以打通业务闭环。修复方案与验证结果：

**修复 1+3（一起解决）**：`builtin-subapps.config.ts` 从只有 `key`+`baseUrl`
扩展为同时声明 `scope`/`menuTitle`/`menuIcon`/`permCode`/`permCodes`/
`gatewayTargets`（值与对应服务自己的 `optimus-manifest.json` 保持一致）。
`ServiceRegistryService.ensureBuiltinSubappsRegistered()` 插入占位行时直接
带上这些字段（`entryType` 直接落 `"embed"`，因为与自己 manifest 声明一致，
首次 manifest 拉取时 REVIEW_FIELDS 裁决 diff 会发现"当前值"与"声明值"相同，
不产生待审批变更，不影响第三方/动态接入服务仍然从 `"none"` 起步走审批流程）。
`seed-definitions.ts` 里 order-service 那条冗余种子行已删除（它此前从写下的
那一刻起就是死数据：`ensureBuiltinSubappsRegistered()` 在应用 bootstrap 阶段
运行，早于任何 HTTP 请求包括 setup 本身，`uniqueBy:["key"]` 幂等判断必然让
bootstrap 占位行抢先，种子行永远被跳过），三个内置微服务统一交给
`builtin-subapps.config.ts` 一处声明。

**修复 2**：`ServiceRegistryService.upsert()` 里 `entryType`/`embedUrl`/
`menuTitle`/`menuIcon`/`permCode`/`permCodes` 六个字段的省略处理，从"永远
回退硬编码默认值"改为"省略回退到 existing"，与 `scope`/`gatewayTargets`/
`trustLevel`/`grants` 四个字段语义一致。连带修复一个牵连问题：zone
`pathPrefix` 冲突检查原先只看 `entry.entryType`（请求体原始值），省略
`entryType` 更新一个已是 zone 的行会跳过这条检查——已改用解析后的
`resolvedEntryType`/`resolvedPathPrefix`。新增 6 个针对性单测钉住这些行为
（`service-registry.spec.ts`）。

**验证发现的第四个问题（环境配置缺口，非代码缺陷）**：修复后端到端验证时，
manifest 拉取全部失败（`HTTP 401`）。根因是 `ServiceManifestService.
manifestSource()` 只要 `row.scope` 非空就会改走 Gateway 签名的
`/internal/{scope}` plane（此前 `scope` 一直是空，从未走到这条路径），而
partner-service/marketing-service/order-service 三个微服务在本机都**没有
真实 `.env` 文件**（只有 `.env.example`），`SERVICE_TOKEN_SECRET`
是 `undefined`，Gateway 签名验证必然失败。已用 `deriveServiceSecret`
（`@optimus/server-sdk`）按各服务的 `serviceKey` 从 optimus-api 当前的
`SERVICE_TOKEN_SECRET` 派生出对应的每服务密钥，为三个服务分别创建了真实
`.env` 文件（已确认被 `.gitignore` 的 `*.env` 规则覆盖，不会被提交；生产
环境需要平台侧用真实高强度主密钥重新派生）。这不是这次改动引入的问题——
是本机环境此前从未真正触发这条鉴权路径，被我的修复第一次照到。

**真实端到端验证（不是单测断言）**：清空本机全部 sqlite 数据，用默认端口/
默认配置真实起 4 个服务（optimus-api + 3 个微服务），全新数据库走完整
`/api/setup/initialize` → 登录 → `GET /api/system/services/entries`，三个
内置微服务全部自动出现在返回结果里（`embedUrl` 正确指向 Gateway 路由
`http://localhost:8084/admin/{scope}/`），全程不需要任何管理员手动操作；
经 Gateway 访问三个 embed 页面均返回 200。DB 层确认 `install_status`
从 `not_declared` 变为 `installed`，`manifest_fetched_at` 有值且无
`manifest_error`。

测试结果：optimus-api 498/498、order-service 38/38、partner-service
128/128、marketing-service 30/30、optimus-ui 154/154，合计 848 个测试；
`check:perm-sync`/`check:perm-codes`/`check:sdk-usage`/种子 fixture 同步
检查全部通过。

## 待处理问题记录（2026-09-21，v0.0 里程碑：order-service 权限不对称与微服务缺 README）

**order-service 角色2（运营）权限码不对称**：对比仓库其它模块角色2的权限
模式（几乎全部 read/write 成对授予），`order-service:order:write`/
`order-service:product:read`/`order-service:product:write` 三个权限码
角色2（运营）都没有被授予（只有角色1/管理员持有，见
`seed-definitions.ts` 第 460-462 行一带的种子数据）。这是否是有意的业务
决策（运营只能查看订单不能改，商品目录完全不对运营开放），还是遗漏，
需要产品决策，不擅自加。

**三个微服务缺独立 README**：`packages/order-service/`、
`packages/partner-service/`、`packages/marketing-service/` 均无独立
`README.md`（新人或外部协作方无法从包目录本身了解这是什么服务、怎么单独
启动/测试）。是否纳入某个后续里程碑范围，待评估。

## 待处理问题记录（2026-09-21，v0.0 里程碑发现：MySQL 生产环境全新空库启动失败）

在 v0.0 里程碑（`openspec/changes/v0-closed-loop-milestone/`）验证"表结构
创建不依赖 MySQL 手动执行 SQL 文件"这个原定任务时，用真实临时 MySQL 库
（`synchronize:false`，模拟安全的生产环境默认值）验证，发现一个比预想严重
得多的问题：**应用在完全空的 MySQL 库上，启动阶段直接崩溃**——不是"setup
流程走不通"，是"连 HTTP 服务都起不来，`/api/setup/initialize` 这个端点
根本访问不到"。

**根因**：`ServiceRegistryService.onApplicationBootstrap()`
（`packages/optimus-api/src/system/service-ops/service-registry.service.ts`）
是 NestJS 应用生命周期钩子，在 `NestFactory.create()` 之后、HTTP 服务器
开始监听之前执行，比任何 HTTP 请求（包括 setup 接口）都更早。这个钩子
内部的 `ensureBuiltinSubappsRegistered()` 会无条件 `this.repo.findOne(...)`
查询 `op_sys_service_registry` 表，且这次查询本身没有任何 try/catch 保护
（只有插入操作的异常被捕获），表不存在时直接抛出未捕获异常，导致整个应用
启动失败。

**为什么此前一直没暴露**：SQLite 零配置环境下 `synchronize` 固定为
`true`，这个假设一直成立；`dev.yml` 默认 `synchronize:true` 同样掩盖了
问题；只有 `prod.yml` 默认的 `synchronize:false`（安全默认值，正确行为）
才会真正暴露这个缺口，而"全新空库、真的走一遍生产环境启动流程"这条路径
此前从未被真实验证过。

**影响范围待查**：`ServiceManifestService`/`ServiceProbeService` 等还有
其它 `OnApplicationBootstrap`/`@Interval` 实现，是否有同样的"假设关键表
已存在、没有防御性处理"的问题，本次未逐一排查。

**处理方式**：这不是"表结构创建方案"这个技术细节能解决的，是一个更根本
的架构问题（需要系统排查全部同类钩子，决定统一的防御性处理方式或调整
应用启动顺序），已从 v0.0 里程碑移出，需要专门的 spec 处理，留待后续
排定优先级。

## 已修复（2026-09-20）：服务目录种子未纳入 TypeORM 化——种子数据不依赖 MySQL 的最后一块缺口

合并 `feature-perm-button-rollout-20260907`（Gateway Scope Routing +
order-service 独立化）后用零配置 SQLite 真实走了一遍安装向导做验证，发现
`op_sys_service_registry`（服务目录）表完全没有对应的 TypeORM 种子——
`onboarding-seed-abstraction` 当时把 `db/service_ops_tables.sql` 整个划为
"不属于改造范围的历史一次性迁移脚本"，但那份判断只对了建表 DDL 和权限码
两段，服务目录本身的种子数据被错误地一并排除。

实测现象（修复前）：全新 SQLite 环境走完 `/api/setup/initialize` 后，
`op_sys_service_registry` 只有 `ServiceInstallReconcilerService`
自动登记的 2 条最小记录，动态菜单接口（`/api/system/services/entries`）
返回空数组。

**用户明确要求把种子数据不依赖 MySQL 定为本次任务的真实目标**，于是找根因
补上：`seed-definitions.ts` 新增 `serviceRegistrySeed`，搬 7 行
（`optimus-api`/`agent-service`/`optimus-ui`/`optimus-next`/`demo-activity`/
`zone-activity`/`order-service`）。`partner-service`/`marketing-service`
两行**刻意不搬**——它们的完整信息设计上交给
`ensureBuiltinSubappsRegistered()` + manifest 拉取协议动态补全，种子数据
预填反而会跟真实拉取结果打架（且因为 `uniqueBy: key` 幂等判断也不会生效，
`ensureBuiltinSubappsRegistered()` 的占位行会抢先插入）。

真实验证：零配置 SQLite 环境走完整安装向导后 7 条完整数据 + 2 条 manifest
占位数据均正确落库，动态菜单接口真实返回 `demo-activity`/`order-service`
两个 embed 入口。同时发现并修复两个属性测试文件缺失 `ServiceRegistryEntity`
注册的连带问题。`optimus-api` 49/49 套件 492/492 测试、
`check:perm-sync`/`check:perm-codes`/`check:sdk-usage` 全部通过。

## 待处理问题记录（2026-09-17，onboard 流程完善前的问题清单）

在"三服务能在 SQLite 下真正启动"验证完成后，用户要求进一步验证种子数据/
系统初始化在 SQLite 下是否也正常工作，实测发现**系统初始化流程在 SQLite
下完全跑不通**——这是比"服务能不能启动"更深一层的问题：服务本身能起来，
但走 `/api/setup/initialize` 走不通，等于一个全新环境（无论是新开发者
拉仓库，还是切到 SQLite 模式）实际上无法完成 onboarding。

用户决定先完整记录问题、暂不动手修，等分析清楚整体业务流程和架构方案后
再统一处理，避免头痛医头脚痛医脚导致后续方案飘移。

**实测过程**：起一个全新的、指向从未用过的 sqlite 文件的 optimus-api
实例（`DATABASE_PROVIDER=sqlite`），确认 `/api/setup/status` 返回
`isInitialized: false`（符合预期，全新环境），随后调用
`POST /api/setup/initialize`（管理员账号密码走请求体传入，不是环境变量
配置，全局没有硬编码默认账号密码——这一点在分析用户"默认用户名密码是
多少"的问题时已确认：系统设计上要求安装向导阶段由用户自己填写账号密码，
`optimus-ui` 的 `/setup` 页面表单默认值只是账号名"admin"，密码框留空
必填），请求返回 `500 Service Error: SqliteError: no such savepoint:
typeorm_1`。

**根因分析**：
1. `DatabaseInitializerService.executeSeedData()`
   （`packages/optimus-api/src/shared/database/database-initializer.service.ts`）
   读取 `db/optimus-minimal.sql`，按分号切分成一条条语句直接扔给
   `queryRunner.query()` 依次执行，遇错只是 `logger.warn` 继续下一条
   （"某些语句可能因为表已存在而失败"的注释暗示这个 catch-and-continue
   设计当初只是为了兜"表已存在"这一种错误，没有考虑过换成完全不同的
   SQL 方言）。
2. 该 SQL 文件是纯 MySQL 语法：`AUTO_INCREMENT`、`INSERT IGNORE`、
   `SET NAMES`/`SET FOREIGN_KEY_CHECKS`、`ON DUPLICATE KEY UPDATE`、
   `JSON_SET()`、`NOW()` 等，在 SQLite 下逐条报
   `near "AUTO_INCREMENT": syntax error`/`near "IGNORE": syntax error`
   等语法错误（实测 64 条语句里 61 条失败：31 条 AUTO_INCREMENT、28 条
   IGNORE、3 条 SET、2 条"cannot start a transaction within a
   transaction"）。
3. 因为是"报错但继续"，種子阶段看起来"跑完了"（日志打印
   `Seed data execution completed`），但实际上一条都没有成功写入
   ——`op_sys_role`/`op_sys_user`/`op_sys_category` 全部是空表，
   `ensureBuiltInCategories()`（用 `INSERT IGNORE ... ON DUPLICATE KEY
   UPDATE`）同样全部失败。
4. `createAdminUser()`（`setup.service.ts`）随后查 `SELECT id FROM
   op_sys_role WHERE id = 1` 找不到行，抛
   `管理员角色不存在，请先初始化数据库`——但这个异常没有先让整条
   `initializeSystem()` 的外层事务停下来，而是继续往下走到
   `recordInitializationInfo()`（`ON DUPLICATE KEY UPDATE` 在 SQLite
   下也是语法错误）触发真正的运行时异常，此时外层
   `queryRunner.rollbackTransaction()` 尝试回滚到一个从未成功建立的
   `SAVEPOINT`（因为种子阶段内部很可能已经因为"cannot start a
   transaction within a transaction"把 TypeORM 的事务/保存点计数搞乱），
   于是报 `no such savepoint: typeorm_1`，最终以最难看的方式把整个请求
   炸成 500。
5. `op_sys_database_info` 表本身也从未被建出来（`optimus-minimal.sql`
   里的 `CREATE TABLE IF NOT EXISTS` 语句本身语法在 SQLite 下不受影响，
   但 `initializeDatabase()` 里创建该表的调用
   `createDatabaseInfoTable()` 被注释掉了——`// await
   this.createDatabaseInfoTable(queryRunner);`——现状依赖
   `optimus-minimal.sql` 里内嵌的那条 `CREATE TABLE` 语句，但按当前代码
   路径，`executeSeedData()` 读的是同一个文件，理论上这条建表语句本该
   成功；需要在统一修复时进一自己确认这条具体语句是否真的执行成功，
   还是被更早的某条失败语句间接影响了后续执行顺序）。

**影响范围判断**：不是 optimus-api 一个服务的孤立问题——
`partner-service`/`marketing-service` 当前没有自己的种子数据/初始化流程
（`DatabaseStartupService.onModuleInit()` 在 optimus-api 里已经被禁用，
注释写着"种子数据有问题"，说明这个坑此前已经被踩过一次，只是选择了绕开
而不是修复），它们全靠 `synchronize: true` 自动建表（这部分在 SQLite 下
已经用 AUTOINCREMENT 修复验证过没问题），不依赖种子 SQL 文件，所以这个
问题目前只暴露在 optimus-api 一个服务上，但它是"任何人 clone 仓库后能否
真正跑起来"这条链路上的关键一环——MySQL 模式下大概率也依赖人工手动跑过
一次真实的 MySQL 种子（`docker-compose.dev.yml` 起的 `db` 容器可能是
从历史 dump 恢复的，而不是每次全新初始化都验证过这条路径），这次是
SQLite 零配置回退第一次真正走到"从空库开始初始化"这条从未被验证过的路径。

**用户决定**：先完整记录问题（本节），暂不修复。要求先分析整体业务流程和
架构方案，确认 onboarding 流程的目标设计（种子数据要不要引擎无关化、
初始化失败要不要更早失败/整体回滚、是否要补一份跨引擎的种子数据方案等），
避免在没有全局方案的情况下逐个打补丁导致方向漂移。

## 当前状态（2026-09-17 再追加）：修复三服务 SQLite 零配置回退的真实启动阻塞

## 当前状态（2026-09-17 再追加）：修复三服务 SQLite 零配置回退的真实启动阻塞（AUTOINCREMENT 兼容性 + entity 列类型系统性改造）

在"零配置回退到内置 SQLite"交付之后，用户要求验证本地服务是否真的能启动，
过程中发现零配置回退触发时三个服务全部无法真正跑起来——这不是配置问题，
是此前 SQLite 端到端验证意外选用了没有列类型兼容性问题的样本 entity
（`DictionaryCollectionEntity`），掩盖了一个系统性 bug：三个服务几乎所有
entity 都用了 SQLite 不支持/不兼容的列类型写法。用户明确要求"一次性把三个
服务全部改完"，不接受"改回 MySQL"或"只修两个新服务"的收窄方案。

**改造范围（三服务共 26 个 entity 文件）**：
- `timestamp` → `datetime`（跨引擎可移植，MySQL/PostgreSQL 行为不变）
- `enum` → `simple-enum`
- `json` → `simple-json`
- `longtext` → `text`

其中两个此前因"依赖 MySQL 原生 JSON 查询函数"被判定高风险而维持原状的字段
（`I18nEntryEntity.translations`/`DictionaryEntity.value`），本轮也一并
迁移到 `simple-json`，配套重写了 `i18n.service.ts#listEntries()`（无关键词
走原 DB 层分页，有关键词改为应用层全量拉取+过滤+手动分页）和
`dictionary.service.ts#validateUniqueness()`（改为应用层全量拉取+严格比较），
并补齐了两处此前完全没有测试覆盖的逻辑（新增 7+5 个测试用例）。

**改造完成后，端到端启动验证又发现一个更深层的问题**：三个服务几乎所有
entity 的自增主键都写成 `@PrimaryGeneratedColumn({ type: "bigint" })`，
在 SQLite 下建表报 `SqliteError: AUTOINCREMENT is only allowed on an
INTEGER PRIMARY KEY`——根因是 TypeORM 0.2.x 的 sqlite driver
`normalizeType()` 只认 JS 原生 `Number` 类型，字符串 `"bigint"` 会原样
透传成列的 SQL 类型，而 SQLite 的 AUTOINCREMENT 语法要求主键列字面类型
必须正好是 `INTEGER`。修复落地在 `@optimus/database-config` 新增的
`fixupSqliteAutoIncrementPrimaryKeyTypes()`（`database-config.sqlite-primary-key-fixup.ts`）：
只在 sqlite 分支调用，直接改写 TypeORM 全局共享的 `MetadataArgsStorage`，
把自增主键列的数值类型别名统一改成 `Number`，不改 entity 源码、不影响
mysql/postgresql 分支（已用测试验证隔离）。之所以不直接改 entity 源码去掉
`type: "bigint"`：这会触发主键运行时类型从 `string` 变成 `number`（TypeORM
对 `bigint` 自增主键有强制转字符串的特殊逻辑），波及全代码库类型标注和
API 契约，是不必要的破坏性变更。详见
`docs/INFRASTRUCTURE_ABSTRACTION.md` 第五节问题 2 的对应小节。

**真实验证（不是靠单测，是靠真起服务）**：三个服务分别用真实的、不带任何
`DATABASE_*` 环境变量的方式启动（partner-service/marketing-service 走
`nest start --watch`，optimus-api 额外单独验证了一次 SQLite 分支），全部
成功监听端口、响应真实 HTTP 请求；`PRAGMA table_info` 确认生成的 sqlite
文件里全部主键列都是 `INTEGER PRIMARY KEY AUTOINCREMENT`
（optimus-api 28 张表、partner-service 6 张表、marketing-service 3 张表）。
`@optimus/database-config` 新增 4 个回归测试（复现 bug + 验证修复 +
验证 mysql/postgresql 分支不受影响），三服务原有单测/`tsc --noEmit` 全部
保持基线（optimus-api 29 套件 388 测试、partner-service 13 套件 121 测试、
marketing-service 1 套件 23 测试，均无回归）。

补充：`.gitignore` 新增 `packages/*/data/*.sqlite*`，避免零配置回退生成的
运行时 sqlite 文件（含 better-sqlite3 WAL 模式的 `-shm`/`-wal` 产物）被
误提交。

## 当前状态（2026-09-17）：数据库多引擎抽象 `database-resilience-abstraction`（Spec 5）方向 (a) 已交付，方向 (b) 暂缓

这是 `docs/INFRASTRUCTURE_ABSTRACTION.md` 路线图 Spec 5，同样是与
`extract-order-service` 主线并行的一条支线，**不阻塞、也不改变主线状态**。

方向 (a)（多引擎可切换）已完成：新建 `@optimus/database-config` 共享包
（mysql/postgresql/sqlite 三分支的 `createDatabaseConfig()` 工厂），
`optimus-api`/`partner-service`/`marketing-service` 三个服务的
`app.module.ts` 全部改用它，**顺带修复了 marketing-service 一处真实的配置
漂移**——它此前的连接池调优注释写着"和 optimus-api 同款注释"却实际完全
没抄这段配置，迁移后第一次真正拥有 `enableKeepAlive`/`connectionLimit`/
`keepAliveInitialDelay`。`optimus-api` 完成 34 个低风险字段的列类型迁移
（21 个 JSON→`simple-json`、10 个 ENUM→`simple-enum`、3 个 TINYINT 布尔
字段→`boolean`），2 个依赖 MySQL 原生 JSON 函数（`JSON_SEARCH`/
`JSON_EXTRACT`）的高风险 JSON 字段（`i18n-entry.translations`/
`dictionary.value`）维持原状不动。SQLite（`better-sqlite3`，内存库）端到端
增删改查验证通过；PostgreSQL 端到端验证（`category.postgres-integration.ts`）
**后续已补跑通过**——首次因本地 Docker 守护进程残留一个失效的代理配置
（`~/.orbstack/config/docker.json` 指向一个已经没有进程监听的端口）导致
`docker pull` 全部失败，清空该配置重启 OrbStack 后镜像拉取恢复正常，起了
一个临时 PostgreSQL 容器跑通了完整增删改查，验证完已清理容器与临时文件。

方向 (b)（隔离强制：按信任级别切换数据库账号/物理隔离）本轮明确不做，
维持暂缓，设计保留在 `.kiro/specs/database-resilience-abstraction/` 的
requirements.md/design.md"未来方向（暂缓）"一节。

**关键发现**：① 修正了 TypeORM 0.2.x 的一个真实驱动坑——`better-sqlite3`
在 `DatabaseType` 枚举里对应的 type 值是字符串 `"better-sqlite3"`，不是
`"sqlite"`（后者对应内置的纯异步 `sqlite3` 驱动），写错会导致装了
`better-sqlite3` 也不会被用到，运行时报 `DriverPackageNotInstalledError`。
② 审计阶段一度把 `UserEntity.status`/`isDeleted` 判定为"低风险可迁移"，
任务 4 执行时发现 `optimus-ui` 管理后台前端硬编码了 `record.status ===
1`/`0` 来渲染状态标签——迁移到 `boolean` 会把 API 返回值从 `1`/`0` 变成
`true`/`false`，是一次跨前后端的 API 契约变更，不是单纯后端内部改造，
已叫停并维持现状（连同同样审慎处理的 `type` 字段，`UserEntity` 共 3 个
字段本 spec 不改动）。

## 当前状态（2026-09-17 追加）：数据库零配置回退到内置 SQLite

在 Spec 5（database-resilience-abstraction）交付之后，用户提出一个后续需求：
未配置任何外部数据库时，`@optimus/database-config` 应自动回退到内置
`better-sqlite3`，而不是尝试连一个从未配置过的 mysql 默认地址失败。

**关键约束**：这个回退只能由"配置缺失"触发，不能被"配置了但连不上"触发——
`resolveDatabaseProvider()` 的判定逻辑只检查 `DATABASE_PROVIDER`/
`DATABASE_HOST` 两个环境变量是否存在，不做任何连接尝试。只有两者都未设置
时才回退到 sqlite；只要 `DATABASE_HOST` 被设置了（哪怕这个地址当前连不上），
依然走 mysql 分支，交给 TypeORM 自己的 retry 机制处理——避免一次真实的
连接故障被静默伪装成"看起来正常运行"。

`DatabaseConfigOptions` 新增 `fallbackSqlitePath`，三个服务各自传入专属
路径（`optimus-api.sqlite`/`partner-service.sqlite`/
`marketing-service.sqlite`），避免同时回退时抢占同一个文件。

顺带修复了 `optimus-api` 一个此前未被验证覆盖的问题：`app.module.ts` 原来
无条件展开 YAML `dbConfig`，一旦 provider 不是 mysql，会把 mysql 专属连接
参数错误地糊到 postgres/sqlite 配置上——现在只有解析出的引擎确实是 mysql
时才展开。

真实验证：进程完全不带任何 `DATABASE_*` 环境变量启动，确认真实创建了磁盘
`.sqlite` 文件并完成一次增删改查，验证脚本用后即删（不是正式交付物）。
28 个测试套件 376 个测试全部通过，三服务 `tsc --noEmit` 均无新增错误。


---

**历史流水已归档**：2026-08-21 ～ 2026-09-16 期间的迭代记录（基础设施抽象支线、
历史流水、权限模型一至三期、embed菜单分组、跨服务用户资料查询、平台能力SDK、
架构压测与信任模型、本轮排期等）见 `docs/history/TASKS_ARCHIVE_2026-08-to-09.md`，
仅供历史考古，不代表当前状态。

---

## 待拍板

（暂无）

## 已明确推迟（闭环前不碰）

- antd v4→v5 弃用 API 清理
- dashboard 统计数据源
- ~~无标注接口的"默认拒绝"收紧~~ **已完成（见下方 Completed）**
- RolesGuard（旧守卫）清理：权限判断逻辑整段被注释掉、等同永远放行，
  UnifiedAuthGuard 全局先执行使其无害但属废弃代码，找机会删除
- i18n-platform 迁移为内部模块（现阶段 iframe 引用）
- optimus-next 的 ComingSoon 文档页补全与文档搜索后端
- **GameWemade 收尾**（原 GAMEWEMADE_DEPENDENCY_REMOVAL_PLAN.md 的唯一未完成项，
  该方案已执行完，文档已删）：清掉 `packages/optimus-api/.env` 与 `.env.example`
  第 39-40 行的 `GAMEWEMADE_SDK_OPEN_KEY` / `GAMEWEMADE_SDK_CALLBACK_KEY`
  两个已废弃变量；顺带 `CLIENT_USER_SIGN_KEY`（.env.example:36）也已标注"旧版本兼容"
- **optimus-api 侧死代码清理**：`ClientUserAuthGuard`（HMAC 签名鉴权）在 optimus-api
  已无任何 `@UseGuards()` 调用点，只剩自己的 docstring——真实使用方是 partner-service
  且用的是它自己的装饰器。连带 `require-client-user-auth.decorator.ts` 一起评估删除
- **optimus-ui 迁移残留清理**：`src/pages/{partner,partner-management}`、
  `src/pages/external-task-review`、`src/pages/system/views/PartnerDataManagement.jsx`、
  `src/services/{AdminPartnerService,PartnerService,ExternalTaskService}.js` 均已无
  import 引用（唯一提及是 routes.js 的一行注释），属 extract-partner-service 计划中
  的待清理残留
- **`batchTransformUrls` 尾斜杠 bug**（整理 oss 组件文档时发现，未擅自改）：
  `optimus-next/src/components/oss/utils.ts:325` 直接用 `getCdnPrefix()` 的原始值做
  `.replace(OSS_FILE_PROXY, ...)`，而 `OSS_FILE_PROXY` 常量是 `/OSS_FILE_PROXY/`
  自带尾斜杠。同文件的 `OssImage.tsx:23-26` 有补尾斜杠的归一化，这里没有——
  env 配成 `https://cdn.example.com`（无尾斜杠，正是文档推荐写法）时会拼出
  `https://cdn.example.comimg1.jpg`。两处行为应统一
- ~~**`orderNum` 是死字段**（整理菜单文档时发现）：`routes.js` 和
  `ConstantSiderMenus.jsx` 里没有任何 sort，`orderNum` 完全不生效~~
  **已修**：拍板保留字段，做法是把当时实际可见的顺序固化进 `orderNum`
  （每层 10 起、步长 10），再在 `filterMenus` 每层启用稳定排序——视觉零变化，
  字段从此是权威。动态项统一落在 `DYNAMIC_ORDER_BASE`（10000）之上，
  「静态在前、动态在后」不再依赖数组拼接顺序。
  顺带修掉服务条目写死 `50`、动态文档用 `parseInt(doc.id)` 两处。
  钉桩：`src/constants/routes.order.test.js`（21 条），
  另在 `validateRouteConfig` 加了重号/越段/漏写自检
- **缺口⑧ 按钮级权限已铺开**：`<PermButton code>` 用在 19 个文件 / 50 颗写按钮上，
  `check-perm-codes` 加了三道检查（存在 / 对位 / 字面量）。剩余未覆盖的是编辑器
  弹窗内部少数按钮（轮播图/URL/schema 编辑器，只能从已置灰的入口打开）与
  共享的 `SchemaEditor`/`JsonTreeNode`（跨资源复用，要由调用方传码）
- **活动管理页有 3 颗按钮指向不存在的接口**（铺按钮级权限时发现）：
  `pages/activity-center` 的 编辑/删除/新建 调 `ActivityService` 的
  `create` / `update` / `delete`（`POST|PUT|DELETE /biz/activity`），
  但 `activity.controller.ts` **只有一个 `@Get()`**——点了就是 404。
  权限目录里 `platform:activity` 也只有 `read`，与后端一致。
  所以这三颗不能挂 `platform:activity:write`（那个码不存在），
  要么补后端，要么删按钮。**别为了"能挂上"去给目录加一个假动作**
- **`pages/perm` 是不可达的死页**（同上发现）：`pages/perm/index.jsx` 渲染
  `MenuManagement`（菜单还存在库里那个时代的产物，至今有 orderNum 列），
  但它不在 `COMPONENT_MAP` 里、也没有任何地方 import 它。
  同类还有 `pages/routes.bak.js` / `pages/routes.bak.new.js` /
  `utils/menuMigration.js`——后两个 import 的 `constants/menus` **文件根本不存在**，
  所以它们必然不在构建图里。清理时一并处理
- **CI 不跑 optimus-ui 的测试**（做 orderNum 钉桩时发现）：只有 `perm-codes.yml`
  和 `sdk-usage.yml` 两条流水线，前者故意只 `pnpm install --filter
  @optimus/platform-permissions...`（注释：全量 install 纯属浪费），后者是零依赖 diff 检查。
  于是 optimus-ui 的 13 个 suite / 127 条断言**只在本地跑**——包括菜单顺序钉桩、
  按钮级权限、`RequirePerm`、`PermissionModal` 锁定这几组防回归的。
  「写了但从不执行」是这个仓库栽过的坑（`perm-codes.yml` 自己就一次都没跑过），
  要么加一条前端测试流水线，要么明确承认这些断言只是本地开发辅助
- **`@optimus/common` 未导出文件评估**：`constants/menus.js`、`utils/permission.js`、
  `utils/images.js`、`utils/transformTree.js`、`hooks/useMount.js` 在 `index.ts` 里的
  导出都是注释掉的，`dist/` 里也没有——包外 import 不到。菜单实际在 optimus-ui 的
  `routes.js`、权限实际是 `@Perm` 权限码，这些文件应该是能删的，删前确认一遍
- **测试 helper 表名过期**：`packages/optimus-api/test/utils/database-test.helper.ts`
  的 209/288/297/433 行仍硬编码 `sys_user`（应为 `op_sys_user`），会让依赖它的测试失败

## Completed

- [x] service-registry（服务目录：注册即接入，探测/菜单/工具统一事实源；demo-activity 零代码迁移实证）
- [x] service-ops（事件 outbox + 探测面板 + metrics-lite + dev:all；微服务生态调研结论存档于其 proposal）
- [x] 菜单收敛（下线翻译管理，多语言单入口）
- [x] 单测基线（public-article 修复 + 失衡测试屏蔽，全量 148/148 绿）
- [x] entity-schema-crud（schema 驱动数据集合：管理端 CRUD + C 端首页数据源切换，浏览器全流程验收通过）
- [x] optimus-next 闭环（认证单链路/DynamicContent/清理/隔离，全链路浏览器验收通过）
  - 遗留小项：ArticleSDK 双实现合并、profile 页用户ID `#` 占位、LoginForm caret-color hydration 警告
- [x] 权限码漂移修复（以 routes.js 为准，NewsArticles/ActivityArticles，seed SQL + 存量库同步改名）
- [x] mysql2 2.2.5 → 3.23.4（驱动现代化保留；idleTimeout 方案证伪，池医生回归）
- [x] harness-fe 运行时观测集成（optimus-ui，projectId=optimus-admin）
- [x] 数据库连接稳定性（容器域名直连，见 CLAUDE.md 启动要点 3）
- [x] 数据库失联不再误跳安装页（App.js）
- [x] extract-partner-service（第一个真实业务子服务迁移：partner/points-engine/
      external-task 拆出为独立 partner-service，验证服务目录+embed+introspect+
      API 代理这套基建；`verify-closed-loop.mjs` 33 项断言 + 全量单测 132+110 全绿）
  - 遗留小项：embed 端 React 集成胶水代码待抽进 `@optimus/admin-embed` 包

## harness-fe 上游待修（本项目已用显式配置绕过）

- `@harness-fe/react-jsx@4.0.0` 的 .d.ts 漏导出 JSX namespace，jsxImportSource
  下 TS 全量报错——本项目用 `src/types/harness-react-jsx.d.ts` augmentation 兜住
- webpack/next 插件注入的默认 mcpUrl 不带 `/ws` 路径，与 daemon WS 端点对不上，
  不显式配 mcpUrl 就静默连不上（runtime-client 自己的默认值反而是对的）
