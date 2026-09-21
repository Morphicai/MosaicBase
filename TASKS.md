# Optimus CMS - Task Tracking

> 保持精简，定期清理，只留进行中的事。
> **全局路线图与阶段完成判据见根目录 `ROADMAP.md`**，本文件只记迭代流水。

## 待处理问题记录（2026-09-21，v0.0 里程碑：order-service 自治能力补齐后端到端验证发现的三个问题）

在给 order-service 补齐 install 能力、接入 `builtin-subapps.config.ts` 后，
用真实起 4 个服务（optimus-api + 3 个微服务，全部零配置 SQLite）走完整
setup→login→approve manifest→查 embed 入口的闭环验证，确认 order-service
的 `installStatus` 从 `not_declared` 变成 `installed`（本次修复的目标缺口
已验证修复）。过程中发现三个此前未记录的问题，均为**记录，不擅自处理**：

**1. `scope`/`gatewayTargets` 是平台裁决字段，manifest 拉取协议不会自动填充，
需要管理员通过 ServiceOps 页面手动登记**——这不是 bug，是 `seed-definitions.ts`
头注释里已经写明的设计（`partner-service`/`marketing-service` 故意不下种子，
交给 `ensureBuiltinSubappsRegistered()` + manifest 协议动态补全），但实测
证实：manifest 协议只会补全 `entryType`/`menuTitle`/`menuIcon`/`permCode`
等自声明字段（且 `entryType`/`permCode` 还需管理员先 approve 才生效），
`scope`/`gatewayTargets` 永远不会被自动填充，必须管理员在 ServiceOps 页面
手动填一次 Gateway scope 才能让该服务出现在 `/api/system/services/entries`
（动态菜单）里。**换句话说：一个全新环境走完 setup 向导后，
partner-service/marketing-service/order-service 三个内置微服务默认都不会
出现在管理端菜单里，除非管理员额外手动操作一次**。这是否符合预期、
是否需要在 `builtin-subapps.config.ts` 里给内置服务补一份默认
`scope`/`gatewayTargets`（该配置目前只有 `key`+`baseUrl`），需要产品/
架构决策，不擅自加。

**2. `ServiceRegistryService.upsert()` 对不同字段的"省略时如何取值"处理不一致，
partial PUT 不安全**——`packages/optimus-api/src/system/service-ops/service-registry.service.ts`
第 389-424 行：`scope`/`gatewayTargets`/`trustLevel`/`grants` 四个字段省略时
会回退到 `existing.字段`（保留原值），但 `entryType`/`embedUrl`/`menuTitle`/
`menuIcon`/`permCode`/`permCodes` 六个字段省略时永远回退到硬编码默认值
（`"none"`/`null`），**不会**回退到 `existing`。实测复现：只传
`{name, baseUrl, scope, gatewayTargets}` 调 `PUT /system/services/:key`，
会把该服务已经生效的 `entryType:"embed"`/`menuTitle`/`menuIcon`/`permCode`
静默清空复位——manifest 拉取协议辛苦按 REVIEW_FIELDS 流程审批过的字段，
一次不完整的 PUT 就能清零，且没有任何报错提示。**实际影响范围有限**：
`optimus-ui` 唯一消费方 `pages/service-ops/index.jsx` 的编辑表单在打开时用
`form.setFieldsValue({...base, ...})` 回填了全部字段，提交时是完整对象，
不会触发这个问题；但任何脚本化调用（运维脚本、未来的第二个前端、直接
curl 调试）都会踩到。是否要把这六个字段也改成"省略回退到 existing"（改成
和另外四个字段一致的语义），还是保持现状但在 API 文档/Swagger 里明确标注
"这是全量替换接口，不支持部分字段更新"，需要架构决策，不擅自改。

**3. `ensureBuiltinSubappsRegistered()`（bootstrap 时机）与 `serviceRegistrySeed`
（setup 时机）之间有一个隐性的执行顺序耦合**——`onApplicationBootstrap()` 比
`/api/setup/initialize` 更早执行（应用启动即触发，不需要等 HTTP 请求），
如果它先把 `order-service`/`partner-service`/`marketing-service` 的 key
占位插入，随后 `serviceRegistrySeed` 里 `order-service` 那条完整种子数据
（含 `scope:"order"`/`gatewayTargets`）会因为 `uniqueBy:["key"]` 幂等判断
（"已存在则跳过"）而被跳过，永远不会写入。这条链路在实测环境里**没有真的
触发**（因为 optimus-api 启动到调用 setup 之间间隔足够长，具体是否触发
取决于 `ensureBuiltinSubappsRegistered()` 与用户调用 setup 接口的时序竞争），
但理论上是一个真实存在的竞态窗口。是否需要让 `serviceRegistrySeed` 优先于
`ensureBuiltinSubappsRegistered()`，或者让后者也去检查并补齐种子里声明的
`scope`/`gatewayTargets`，需要架构决策，不擅自改。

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

## 上一迭代（2026-09-16）：基础设施抽象支线交付 `cache-provider-abstraction`（两轮），订单域主线未动

这是与 `extract-order-service` 主线并行的一条支线（`docs/INFRASTRUCTURE_ABSTRACTION.md`
路线图 Spec 1），**不阻塞、也不改变主线状态**——`extract-order-service` 仍是
0/23，尚未开工，下一次要推进主线时从它开始。

`cache-provider-abstraction`（`.kiro/specs/cache-provider-abstraction/`）分两轮
交付，均已完成：

- **第一轮（任务 1-13）**：`@optimus/cache-contract`（`ICacheService` 接口 +
  开放的 `CacheProviderRegistry` + `CacheFactory` 单例工厂 + 内置零依赖的
  `MemoryCacheService`）与 `@optimus/cache-redis`（`RedisCacheService`），形状
  对齐仓库已验证的 OSS 样板，但修正了它的两处历史欠账（封闭 switch → 开放
  Registry；接口内嵌 → 独立 workspace 包）。`optimus-api` 完成最小装配
  （`CacheModule`，DI 令牌 `CACHE_SERVICE`）。
- **第二轮（任务 14-19）**：交付后发现第一轮遗留一个错的隐含假设——"任何微服务
  可以各自 `import` 该包、各自实例化"，这与"基座提供能力、微服务是消费者"的
  原则冲突。修正为：只有 `optimus-api` 直接调 `CacheFactory`；新增
  `CacheServiceController`（`/service/cache/*`，service token 鉴权 +
  `cache:read`/`cache:write` grant，与 `platform-user-profile-query` 同一鉴权
  范式）把本地缓存实例暴露成跨服务能力；新增 `@optimus/cache-remote` 包
  （`RemoteCacheService`，实现同一个 `ICacheService`，业务代码切
  `CACHE_PROVIDER=remote` 即可透明切换）。**隔离机制**：最终存储命名空间
  由 `buildCacheKey(调用方经 service token 验证出的身份, 调用方自定义
  namespace)` 组合而成，身份段完全来自鉴权结果，调用方无法通过请求参数
  影响它。

验证：`cache-contract` 26/26、`cache-redis` 15/15、`cache-remote` 13/13、
`optimus-api`（`jest.unit.config.js`）26 套件/367 测试，合计 421 个测试全绿；
`optimus-api` 全量 `tsc --noEmit` 无新增编译错误。端到端联调
（`examples/infra-demo/run.mjs`，7/7）跑通真实 `optimus-api` + 真实
`RemoteCacheService`，过程中发现并修复一个真实 bug（`has()` 命中 `false` 被
`ResultData` 的 `data || null` 坍缩成 `null`）。

**第三轮（2026-09-16 追加）：第一个真实业务接入点 + 死代码清理**——两轮交付
完成后审计发现，`CACHE_SERVICE` 此前零处真实业务消费，纯粹是抽象+实现没有
接进任何功能。已处理：
- `shared/guards/initialization.guard.ts`（全局守卫，判定"系统是否已初始化"）
  把手写的 5 秒 TTL 布尔字段缓存换成了 `CACHE_SERVICE.get/set/delete`。
  顺带修了一个此前存在的潜在 bug：这个 guard 在 `AppModule`
  （`{provide:APP_GUARD, useClass:InitializationGuard}`）和
  `InitializationModule`（供 `SetupService` 注入调 `clearCache()`）里各自
  注册了一份实例，`clearCache()` 清的是它自己那份从未被请求读过的缓存，对
  真正拦请求的实例毫无影响；换成共享的 `CACHE_SERVICE` 单例后两边天然共享
  同一份缓存状态。新增 6 条测试（含一条专门验证这条跨实例可见性）。
- 审计一并发现 `shared/cache/` 下有一条完全死掉的调用链
  （`auto-cache.ts`→`redis-cache.ts`/`memory-cache.adapter.ts`/
  `cache.interface.ts`，顶层 `AutoCache` 类全仓库零消费者），已删除四个文件。
  **注意区分**：同目录的 `memory-cache.ts`（`MemoryCache` 类）不是死代码，
  被 `temporary-url.service.ts`（OSS 临时签名 URL 缓存）和
  `short-link.service.ts`（短链解析缓存）两处真实业务直接使用，予以保留。
- 限流用的 9 处手写 `Map<string,{windowStart,count}>` **刻意不迁移**——限流
  要"读到即原子自增"，`ICacheService` 的 get/set 不是原子操作，硬套有竞态，
  这是另一个能力语义，留给 ROADMAP.md 里排定的 Spec 2
  （`rate-limit-provider-abstraction`）处理。

验证：`optimus-api` 全量 27 套件/375 测试全绿（新增 6 条）；`tsc --noEmit`
仍是同一批 16 个存量错误，无新增；重新 `pnpm build` + 起真实进程后
`pnpm verify:infra-demo` 7/7 通过。

**待办、明确不在本轮实施**（用户已确认"记录即可，不需要现在实现"）：
服务注册表 `op_sys_service_registry` 目前 100% 靠数据库驱动
（`service_ops_tables.sql` 种子 + admin 端"登记服务"POST），内置一方服务
（`optimus-api` 自己、`optimus-ui`、`optimus-next`、`agent-service` 等）
没有任何 JSON/环境变量兜底路径——种子 SQL 没跑过或者这行被误删，连平台
自己都会从服务目录里消失。用户希望内置服务改走 JSON/环境变量声明、只有
非内置（三方/后续动态接入）的服务才走数据库。这是核心机制
（`ServiceRegistryService` 读路径、admin 写路径要不要拦截内置 key、
`CLAUDE.md`"登记即接入"表述）的架构变更，留待单独一轮处理，先记在此处
和 `docs/INFRASTRUCTURE_ABSTRACTION.md` 里，避免和这轮的缓存业务接入互相
打断。

已明确记录为**暂缓、不做**的方向：让第三方团队像"注册服务"一样把自己的
缓存后端接进 `CacheProviderRegistry`（Open Service Broker API 式的
Broker/Catalog 模式）——现在没有第二个真实的"外部团队想接自己后端"的需求，
属于过度设计；触发条件与信任边界分析记在
`docs/INFRASTRUCTURE_ABSTRACTION.md` §十三。

## 历史流水（2026-09-13）：权限、manifest、营销子应用与一方商品购买闭环均已完成

`subapp-manifest-registration` 与 `permission-model-gaps` 均已完成并归档。
`extract-marketing-service` 已完成 24/24、合并并归档；生产拓扑 5.3 也已完成本地真实验收；订单服务已完成骨架、manifest、管理台、服务目录接入、动态分流与主服务代码删除。当前又完成 `product-catalog-purchase-loop`：商品目录、后台维护、服务端定价、订单商品快照、Mock 支付、不可变订单事件、幂等履约和失败重试均已落地并通过真实开发环境验证；真实支付渠道、营销活动和二方/三方远程履约仍另开变更。

- **商品→购买闭环已完成**：`op_biz_product` 是运行时商品事实源；C 端只能购买 active 商品，服务端价格覆盖客户端展示金额；支付确认后按 `fulfillmentKey` 执行履约，履约记录与事件可追踪。当前内置 handler 明确为 demo，不代表真实游戏权益已经发放，详见 [`docs/ORDER_PURCHASE_LOOP.md`](docs/ORDER_PURCHASE_LOOP.md)。
「子应用声明自己有什么能力」从设计变成一条真在跑的链路：

- **支付基础设施已建立**：`PaymentProviderRegistry` 支持按 `providerCode` 分发，
  Mock 是第一个 provider；订单系统通过 `OrderEventService` 记录创建、支付、回调、
  重复通知、免费支付和确认收货，数据库事件表是不可禁用的事实来源。当前尚未接入
  微信、支付宝或聚合支付渠道。

- **一方商品目录已建立**：商品后台接口为 `/admin/products`，同一 order-service embed
  内部按权限切换订单/商品模块；`productCode` 不可修改、商品只能下架；商品代码与价格
  不再由前端或 TypeScript 常量决定。`POST /biz/order/:orderNo/pay` 返回统一支付凭证，
  开发环境通过 `/mock-payment` 完成确认；履约按 handler key 幂等执行。

- **协议 v1 全链路**：固定路径 `/.well-known/optimus-manifest` → 解析（版本分支 /
  平台裁决字段忽略并留痕 / 归属校验）→ 指纹判等 → 落库 + 修订历史 → 面板展示。
  `partner-service`（3 资源 6 动作）、`marketing-service` 与 `demo-activity`（1 资源 1 动作）都已真实落库
- **拉取范围收窄到 `entryType ∈ {embed, zone}`**。原先拉全部 enabled 服务，把平台
  自身也拉了进去，`optimus-api` 恒 `HTTP 404`——`platform` 的目录**有意**在
  `platform-permissions` 包里，走不到 manifest。**常红的信号等于死信号**：
  `manifest_error` 长期躺三四条，真正该有声明的子应用坏掉时没人认得出来。
  收窄的同时必须清僵尸失败态，否则旧错误变成永久红，等于没收
- **服务状态页单独一张卡片**，与 health 分开：一个服务可以 `/health` 200 得很健康
  同时 manifest 拿不到，那是「活着但没自声明」不是「挂了」

### 顺带修掉的一处活缺陷

文档审计（逐条拿代码核 `PERMISSION_MODEL.html`）抓到：
`partner-service/admin-app/src/App.jsx` 用 `perms.includes("PartnerManagement")`
给整个 embed 管理台设门。那行 2026-08-24 写下时是对的，三段码迁移后该扁平码
不再被授予，于是**除超管外所有人打开管理台都是 403**。迁移当天没暴露，因为唯一
在用的账号是 `type=0` 超管，走 `['*']` 绕过了整条判定。

「判定」层本该抓到它，两个盲点让它漏了——**都已修并各植入探针反向验证**：

1. 只扫 `packages/<pkg>/src`，漏掉嵌套的 `admin-app/src`。子应用前端恰恰最该扫：
   离平台最远、迁移时最容易忘
2. `includes("*")` 的超管豁免按整行判，一行里两者都有时后半截真正的手写判定被
   一起放过。`fb8ebc5`「补上三处扫描器看不见的手写判定」漏掉的第四处就是这么漏的

### 权限模型：机制与数据均已闭环

授权界面的新写入逻辑已经按资源动作展开，版本库 seed 与开发库均为 73 条具体动作码
（管理员 40、运营 33），无通配。scratch 库从零导入、真实登录只读/读写行为、
模拟新增 `platform:content:delete` 与直接 API 写入通配旁路均已验证，`permission-model-gaps` 21/21 完成。
目录前置已全部齐（platform 15 资源 / partner-service 3 /
marketing-service 3 / order-service 1 / demo-activity 1）。

原先的排期漏了一个依赖：`codesForLevel` 在**前端**，要展开就得知道每个资源的
动作集合。现在 `subapp-manifest-registration` 的 **9.1（后端汇总接口）与
9.2（前端改读它）已经完成**，组 2/3 也已执行；剩下的是 seed、严格检查和最终验证，
不是汇总接口阻塞。

### 台账勘误

两处我自己写错过的，记下来免得后人照抄：

- 任务 1.2 写「demo-activity 是外部子应用，本仓库没有可读的声明，需要外部协作」
  ——**错的**。它就在 `examples/demo-activity/`，36 行零依赖静态服务器，
  加一条路由就够了。同处写的「2 码」也是推断，实际只有 `app:read` 一个动作
- `PERMISSION_MODEL.html` 曾写按钮铺了「19 个文件 / 50 颗」，那个数字**在写下时
  就是错的**（回到当时的提交实测是 21/54，不是漂移）。现已改为当场数的命令

---

## 历史流水（2026-09-06）：权限模型一/二/三期落地，余 dev 库迁移待执行

> 这是历史记录，不代表当前状态。当前状态见本文件顶部（2026-09-12）。

积压的 11 个已完成变更全部归档，`openspec/changes/` 从 20 个降到 9 个活跃变更，
同时建立起 `openspec/specs/` 规格基线（18 个能力）。顺带修掉两处台账失真：

- `extract-partner-service` 4.5 补勾 —— 管理页实际已在第 5 组随 `admin-app/`
  （独立 Vite + React 18 + antd 5）交付，只是复选框没勾，不是待办
- 8 个早期（08-23 那批）spec delta 是老格式（`# Spec:` + 2 级 Requirement），
  `openspec archive` 解析不出 delta 操作而中止。统一转成
  `## ADDED Requirements` + 3 级 Requirement / 4 级 Scenario，四个变更重新 validate 通过。
  08-24 之后的变更已全部是规范格式，属一次性历史债

9 个活跃变更里 7 个是主线（见 ROADMAP §二），另外两个不在主线上：
`platform-closed-loop` 21/22 差一项真实验收（需完整环境，见 ROADMAP §六）、
`micro-frontend` 16/19 有意挂起等触发条件。

## 历史记录：权限模型第三期三段码迁移（2026-09-06）

一/二期把地基砌好（判定核心 + 菜单声明 `requires`），这期把存量 22 个扁平码
真正换成 `namespace:resource:action`，并让四处判定跑同一份实现。

**验收判据先于动手确定**：写 `scripts/perm-snapshot.mjs` 冻结「每个角色能访问哪些
端点」的基线，迁完逐条比对必须完全一致（管理员 153 / 运营 130 / 普通用户 0）。
端点声明变了是应该的，可达性变了就是迁错了。靠人眼扫 166 个端点的 diff 在这个
规模上不成立——而且开发环境撞不到，唯一的真实账号是超管，走 `*` 全通。

**声明侧当场按读写落位，授权侧一律给通配。** 原设计是先统一迁成
`platform:user:manage`、读写留到以后拆。实际改成：类上标
`@PermResource("platform:content")`，动作由守卫按 HTTP 方法推导；角色持有的码
迁成 `platform:content:*`。角色能力没变（通配覆盖两个动作），但"只读"从这一刻起
就配得出来，不用再排一期。代价是**声明侧的正确性依赖 HTTP 方法与语义一致**——
一个用 GET 做删除的接口会被推导成 `:read`，只读角色就能删数据。

**扫描器有盲区，而盲区里有三个真实故障。** 静态检查只认装饰器，于是漏掉了
"不用装饰器、自己 `perms.includes(code)`"的代码。通配码下 `includes` 恒为 false：

- `agent-service` —— 迁完除超管外没人调得动 agent
- `server-sdk` 的 `hasPerm` —— 这是**发给子服务/外部团队**的判定入口，
  错在这里接入方只会看到"明明授权了却 false"，排查方向完全指错
- `perm.controller` 的批量校验 —— 前端问"我能不能干这件事"的依据

三处都修了，检查器补上这个扫描面并验证过判别力。教训是：**扫描器覆盖不到的地方，
就是缺陷会长期活着的地方**——判断一个检查有没有用，要看它漏掉了什么，不是它拦住了什么。

**授权界面被迁移打穿了，症状很隐蔽。** 清单是从页面 `requires` 反查的，而页面只声明
`:read`；角色实际持有 `:*`，在清单里一个都找不到，会被整片标成"未对应任何页面"的
孤儿，界面文案还写着"确认后可以取消勾选"。运营照着做就把写权限全删了。改成按
**资源**授权、每项三档（不给 / 只读 / 读写），并把"打开弹窗什么都不改点保存"
这条路径用往返测试钉死。

**顺带清掉两处二期留下的残骸**：`getRouteByCode()` 与 `PermissionManager` 的两个
方法都在读已删除的 `route.code`，对任何输入恒返回 false/null——一个静默给错答案的
权限函数比没有更糟。

**partner-service 的守卫测试原本是假绿的**：admin 段两条"放行"用例走的都是绕过码
比对的分支（超管 / `@AllowNoPerm`），**没有一条覆盖"码匹配所以放行"**。
即使 `matches` 恒返回 false 也照样 100% 通过。已补齐。

**遗留**：dev 库的一次性 UPDATE（`db/perm_three_segment_20260906.sql`，含 DELETE，
待确认后执行）与依赖它的真实登录验证。

## 权限模型第一期：`@optimus/permission` 判定核心（2026-09-06，已归档）

**背景是两个结构性缺失**，不是"想重构"：① 权限码是不透明的扁平字符串
（`OrderManagement`），平台无法回答"这个码属于谁、能做什么、越界没有"——而
一/二/三方都会开发子应用是既定场景；② `perms.includes(code)` 这行判定
**在四个地方各存一份**（api 守卫、partner-service 裸写 introspect、
optimus-ui 的 `filterMenus`、将来的子应用前端），各写各的必然漂移。

**码的形态定为 `namespace:resource:action`。** 三段各解决一件事：namespace 是归属、
resource 是对什么、action 是做什么（当前完全没有动作粒度——按钮权限被移除后，
持有 `OrderManagement` 的人能看能改能删，无法表达"只读"）。

**命名空间是整套设计的安全支点。** 前两版设计里我一直在用"授予即批准"这类机制去补
"三方声明宽松码蹭可见性"的洞；改成"一个服务只能声明自己 namespace 下的码"后，
这个洞**免费消失**，且不需要任何批准流程。`belongsTo()` 就是这条防线。

**四个刻意的取舍**（实现里都有注释）：
1. **中缀通配不支持**（`*:campaign:read` 非法）——它跨越命名空间边界，
   等于开一个绕过归属校验的口子。只允许后缀通配
2. **required 侧不接受通配**——`@RequirePermission("partner:campaign:*")`
   等于声明方自己放宽门槛
3. **`canAny([])` 返回 false**——空数组直觉像"无限制"，实际语义必须是"只有超管可见"。
   这条容易写反
4. **判定永远不抛异常**——拼错的码、缺主体、非法要求一律 fail-closed。
   让守卫因为一个拼错的码抛 500，比返回 403 更糟

**`evaluate` 返回对象而非 boolean**：数据范围（scope）是迟早要加的一维
（"渠道经理只看自己名下的合伙人"），一开始就返回对象，后面加不用改所有调用点。
第一版恒为 `all`——**平台只判"能不能做"，范围由子服务按自己的领域模型翻译成
where 条件**。平台不认识 L2 的字段，这条边界不能破。

**关于 CASL**：结论是平台地基不用它，但理由不是"以前没用过"（那是对现象的观察，
不是对设计的判断）。真正的理由是条件规则的定义方必须懂领域模型，而平台不懂 L2 的
领域模型；且 ability 是对象，跨进程要 packRules 序列化 + 子应用装引擎，
而 `codes: string[]` 通过 introspect 和 embed 握手天然传得过去。
子服务内部要用 CASL 判数据范围是它自己的选择。

**实现期踩到的一个坑**：`Object.assign(fn, { name })` 在编译成 CJS（严格模式）后
直接抛 `TypeError`——函数的 `name` 是 `writable:false`。改用具名函数表达式。
单测当场抓到，没漏出去。

**自查时发现两个真问题，已修**（这轮 review 的实际产出）：

1. **DSL 的类型承诺是假的。** `definePermissions` 声明"拼错编译期就报"，
   但 `P.campaign.write` 的实际类型是 `` `partner:campaign:${string}` ``——
   `P.campaign.writ` 这种拼错**编译器不报**。根因是 `S extends PermissionSpec`
   不保留数组字面量类型，`["read","write"]` 被推断成 `string[]`。
   加 TS 5.0 的 `const` 类型参数修复，并补一条带 `@ts-expect-error` 的测试钉住它
   （去掉 `const` 修饰，该测试立刻红——验过）
2. **规则链扩展点被自己堵死了。** `evaluate` 在进规则链**之前**就短路了
   "codes 为空"，而那是 `holdsCode` 这一条规则的判据，不是 `evaluate` 的。
   将来接"资源归属于自己"这类与 codes 无关的规则时，一个 codes 为空但拥有资源的人
   会在规则跑之前就被判死——留的口子等于没留。短路已下沉到 `holdsCode`

**本期不接线**：不改 `@Perm`、不改 `filterMenus`、不建表、不迁码。
交付物暂无消费方是有意的——接线要动守卫与菜单过滤，先把纯函数部分测透，
接线时才能确信"出问题不是核心的锅"。

完整设计（现状梳理、四个视角、明确不做的清单、四期规划）见
`docs/PERMISSION_MODEL.html`。

## ④ embed 菜单两层分组——阶段三收口（2026-09-05，已归档）

**服务目录新增自引用 `parentKey`**,一个团队可以登记多条 embed 记录并归到同一父节点。
在这之前 `key` 唯一索引把「一条记录=一个入口=一个菜单项」焊死,partner-service 只能
把两个逻辑独立的功能塞进一个 iframe 用 antd Tabs 做伪子菜单。

**规则设计上省掉了一整块预想的实现。** design.md 设想要写 `checkCircularReference`
遍历链路找环;但菜单**两层封顶**,只要规定「父必须是顶层记录」,自引用、A↔B 的环、
三层嵌套三种坏数据一次全挡住,一条判断顶掉一个图遍历。

**三处「两种失败里选轻的那个」**(实现里都有注释):
1. 父节点可以是没有 `embedUrl` 的纯分组条目,点它只展开
2. **父被禁用时子节点提升到顶层**,而不是一起消失——让一条 enabled 的记录静默不可达
   是更糟的失败,会以为服务坏了。同一条规则顺带兜住「parentKey 指向不存在记录」的脏数据
3. 子项全被权限挡掉时,没有 `path` 的父节点自己消失,不留点不动的空壳
删除**不做级联**:静默带走子记录误伤不可撤销,改为拒绝并报出子节点 key。

**接口从平铺变成树,顺带发现一处会静默坏掉的地方**:`pages/embed/index.jsx` 原先
`(res.data||[]).find(e => e.key === serviceKey)` 只扫第一层——不改的话所有子菜单
都会报「服务不存在」。tasks 里没列这一项,是改了返回形状之后自己找出来的。

**自己造的一个 bug 被单测当场抓到**:父不可见的子节点先被当顶层加入,又在挂载循环里
被 push 一次,同一条出现两遍。已把「是否归组」抽成一个判定,两个循环共用同一判据。

**顺手修了测试桩的一处失真**:`mkRepo` 的 `find` 原先忽略 `where` 直接返回全表,
「查子节点」这类调用在测试里永远拿到全部行——桩比实现宽松,测试就测不出真实行为。

**目视确认已由使用者完成(2026-09-05)**,四条都对:父节点点击只展开、两个子项各自
进独立的 `/embed/:key` 且都能加载出页面(不是「服务不存在」——这正是从平铺改成树
之后最容易静默坏掉的地方)、两条存量条目位置不变。

确认时看到的一个现象**是预期内的**:两个子菜单点进去是同一个页面。示范行里的
`?view=partner` / `?view=external-task` 目前是装饰性的——`admin-app/src/App.jsx:66`
是 `<Tabs items={TABS} defaultActiveKey="partner" />`,全文没读 `location.search`。
菜单分组、独立路由、独立 iframe 会话都是真的,只是落地后停在同一个默认 tab。
design.md 把「拆成可用 URL 直达的视图」划给 partner-service 自己,不在 ④ 范围内。

确认后示范分组行已按归档件 4.1 的语句删除(先子后父,dev 库回到 7 条)。

**顺带补上种子数据的三个缺口**(是"新环境装出来能不能用"的问题,单测测不到):
1. **`grants` 不在 seed 的列里** → 新库所有内置服务 grants 为 NULL,而 `toEntry()`
   把 NULL 归一成空数组,于是 ⑦ 刚做完的 `@RequireGrant` 接口在新环境一律 403。
   已存在的库由 `service_registry_trust_model.sql` 的 UPDATE 兜底,新库只能靠 seed
2. **`partner-service` 根本不在任何种子文件里** —— 它是 2026-08-24 手工登记的,
   只存在于这台机器的 dev 库。新环境装出来没有这条目录记录,等于第一个拆出去的业务
   服务「没登记」:C 端 `/biz/partner` 等前缀不分流(而且是静默的,请求照常转给
   optimus-api 然后 404),管理端也没有它的菜单
3. `api_path_prefixes` 同样不在 seed 列里

验证方式是**真装一遍**:新建空库按文档顺序导入 `optimus-minimal.sql` +
`service_ops_tables.sql`,与 dev 库逐行比对影响行为的 8 个列,`diff` 无差异;
重复导入一次条数仍为 7(`INSERT IGNORE` 幂等)。验证用的临时库已删。



## ⑦ 跨服务用户资料查询——信任模型的第一个生效点（2026-09-05，已归档）

**新增 `GET /api/service/user-profile/{basic,full}/:userId`。** 由来是业务方各自
冗余存一份会漂移的用户名快照(`partner_profile.username` 是已验证的案例)。

**在这之前 `@RequireGrant` 是零调用点**——grants 存得下、守卫写好也测过,但没有任何
接口真的被它拦住,信任模型是「可配置但未生效」。⑦ 把它变成「真的在拦」。

**新增了一种认证模式。** 原先只有 admin/client/anonymous 三种,而全局的
`UnifiedAuthGuard` 先于模块级的 `ServiceGrantGuard` 执行——不加 `AuthMode.SERVICE`,
service token 会先被当成无效的管理员 JWT 拒掉,`@RequireGrant` 根本轮不到执行。

**`@ServiceAuth()` 漏挂 `@RequireGrant` 时 fail-closed**(403,且在验 token 之前
就拒):只挂前者等于「任何登记过的服务都能调」,而漏挂从外部看不出来。与「未标注
权限的 admin 接口一律拒绝」是同一个立场。

**字段白名单,且在 SQL 层就只 select 白名单列**——不是查回整行再删字段,
`passwordHash` 根本不离开数据库。**phone 两档都不给**:它既是登录标识也是短信/
二次验证的落点,敏感度高于邮箱;真有需求应单独开 grant,不塞进 full 搭车。

**真实验证 10 个场景,两条是关键证据**:已下线的服务、以及没人登记过的 serviceKey,
即使 token 在密码学上完全有效也一律 403 —— **token 只证明「我是谁」,能做什么每次
都从服务目录现读**。所以下线服务后旧 token 立刻失效,不必等它过期。

**启动才暴露的坑**:`ServiceGrantGuard` 在**使用它的那个模块**的注入上下文里实例化,
它依赖的 `ServiceRegistryService` 必须在那里能解析到。AuthModule 导出了 guard 本身
但没把 ServiceOpsModule 一起再导出,所以新模块要显式 import 它。
**tsc 干净、单测全绿,进程仍然起不来**——这类错误只有真起服务才会报。

**修正一处自己写错的数字**:ARCHITECTURE 里「10 处存量债」实际是 **9 处**
(3 处跨域注入 + 6 处裸写 HTTP,其中 2 处只是注释提到路径)。原数字是照着一次
带自匹配噪声的输出写的——那次运行把脚本自己的规则字面量也算了进去。

**后续闭环已补齐**：partner-service 原先的私有 `optimus-api-client.ts` 已迁移到
`@optimus/server-sdk` 与 `@optimus/platform-client`，真实 C 端与管理端 introspect
均验证通过，平台 SDK 当前已有 partner-service、marketing-service 两个真实消费方。

## ③ 平台能力 SDK + 架构约束的 CI 检查（2026-09-05，已归档）

**`@optimus/platform-client` 发布到 workspace**：`uploadFile` / `createShortLink` /
`getEnvironment`，零运行时依赖。27 例单测 + 真实 api 打通(注册的 client 用户 token、
真实上传落到 MinIO、真实短链)。

**三处契约细节封进包里**,消费方不必再读 controller 源码:

1. **`needThumbnail` 只在 true 时发送**。平台 DTO 是 `@Type(() => Boolean)`,而
   multipart 的值一律是字符串——`Boolean("false") === true`,**传 false 会被反向
   解读成"要缩略图"**。省略是表达 false 的唯一安全方式
2. 响应字段名不一致(`thumbnail_url` 蛇形、`type` 其实是 mimeType),SDK 归一
3. **短链返回的是站点根相对路径,不是绝对 URL**——spec 原文写"完整 URL"与事实
   不符,已按事实改 spec。SDK 不替消费方拼域名:拼错域名的短链比没有短链更糟,
   而该用哪个域名取决于分发渠道,只有消费方知道

**没有依赖 `@optimus/server-sdk`,与原设计相反**:封装的三个能力两个要
`@ClientUserAuth()`(用户的 token)、一个匿名,**没有一个吃 service token**。
为"看起来分层正确"加一个用不上的运行时依赖不值得。

**CI 检查 `scripts/check-sdk-usage.mjs`**(本仓库第一条流水线,`.github/` 此前不存在):
- 两条规则:裸写 HTTP 调平台接口;跨业务域 `@InjectRepository` 别人的 entity
- **只查 diff 新增行**,存量违规不追溯——堵新增和清存量混在一起,规则上线当天
  就会被整体关掉
- 扫描范围用**反向名单**(排除"平台自己"的目录),新拆的服务自动被覆盖
- 豁免要写原因:没有豁免口,人只会整个关掉检查

**归档后发现 DoD 没满足,当天补齐**:③ 的 DoD 原文点名了"裸写 `/auth/introspect`、
**跨业务 `@InjectRepository`**"两类,第一版只做了前者。补上后全量体检报出 **10 处
存量债**(partner→points-engine 的 4 处跨域注入 + 5 处裸写 HTTP + zone-activity 1 处),
都是 ⑧ 拆分前要还的账,不卡 CI。

**踩坑记录:`pnpm install --filter <pkg>` 会按过滤后的项目集裁剪整个虚拟 store。**
typeorm 等不属于该项目的包被直接删掉,正在跑的 api 立刻报
`Cannot find module './InsertQueryBuilder'`。恢复要跑一次**不带 `--filter`** 的
`pnpm install --frozen-lockfile`,并**重启进程**(peer 后缀变了,老进程还指着旧目录)。
新包的依赖是手工往 lockfile 的 importers 段补的,前后 md5 一致、45 处 `libc` 未丢。

## ② 环境信息读口完成 + 阻塞项清理（2026-09-05）

**② platform-environment-info 5/5 已归档。** 新增 `GET /api/environment`,
匿名 + 限频 120/分,返回 `{environment, rootDomain, cookieDomain}`。它是 ③
platform-client-sdk 的前置,而 ③ 是 ⑧⑨ 的硬依赖。

核实配置时发现两件与任务假设不同的事:① `SITE_DOMAIN` 有两条读取路径且取值不一致
(yml 的 `app.file.domain` 带默认值 vs oss.controller.ts 读的裸环境变量),接口以配置
系统的正式条目为准;② `COOKIE_DOMAIN` 留空是本地开发的**正确状态**而非漏配
(host-only cookie 才能被 localhost 接收)。首次实现用 `config.get("SITE_DOMAIN")`
拿到空值,**真实请求才暴露**——单测过了不代表对。

**清掉三个遗留阻塞项**:
1. 测试表名过期——实际 9 处(记录里写的 4 处),还涉及 `sys_role` 与两个 e2e spec。
   会污染 ⑧⑨ 的「全量测试绿」判据
2. `packageManager` 与 lockfile 矛盾(声明 8.15.1 但 lockfile 是 9.0)——
   **按声明版本装依赖直接失败、生产镜像构建不出来**,⑤ 就是被这条卡住的。
   已统一到 pnpm@9.15.4
3. `batchTransformUrls` 尾斜杠——已验证无尾斜杠 env 从 `comimg1.jpg` 修正为
   `com/img1.jpg`

**并修正技术债清单里两处失实记录**(错的记录比没记录更危险):表名过期的处数;
以及 `RolesGuard` 记的「已无调用点」是错的——`admin-order.controller.ts:17` 与
`database-backup.controller.ts:24` 都还在用它,其权限比对整段被注释、无条件放行。
当前无害(UnifiedAuthGuard 先执行且已 fail-closed),但谁以为它在起作用就会误判
安全性。没有贸然删,删前需单独验证那两个 controller 的权限声明。

**顺带修一处会持续埋坑的配置**:`jest.unit.config.js` 的 `testMatch` 是显式白名单,
新模块不加进去测试写了也不会执行——这也是 test/ 目录过期表名长期没被发现的原因。

## ⑤ 生产拓扑改造（2026-09-12，19/19）

三条流量路径拆开:C 端经 optimus-next 自托管(不经 Caddy)、管理后台走精简 Caddy、
embed 各自独立站点。Caddyfile 重写并改用 compose 容器名寻址;新增
`docker-compose.prod.yml` 与 `packages/partner-service/Dockerfile`;
entrypoint 不再启动 Caddy(已是独立容器,会抢 8080 且解析不了容器名)。

**关键实证**——经 optimus-next 打 `/api/biz/partner/profile` 得 **401**,而直接打
optimus-api 同一路径得 **404**。这组对照证明分流真的生效:若没生效,前者必然也是
404,而 404 正是改造前生产拓扑下的失效形态。zone 路径 `/activity` 经 next 得 200
且内容来自 zone-activity。partner-service 独立镜像(591MB)构建成功并接库跑通,
`/health`、`/metrics-lite`、`/admin/` 静态页均正常。

**做部署产物挖出三个既存缺陷**(此前从未暴露,因为没人真正构建过生产镜像):
① 根 Dockerfile 用 pnpm@8.15.9 配 lockfileVersion 9.0,生产构建链早已断裂;
② partner-service 缺 dayjs 声明;③ 缺 @types/multer。均已修复。
又一次印证不变量第 4 条:迁移不是搬运,是给沉睡代码做第一次体检。

**两个构建环境的坑已写进 tasks.md**:registry 必须避开 npmmirror(拉大包挂住);
改 lockfile 必须在 Linux 容器里做(macOS 上会丢 45 处 lightningcss 的 libc 平台
字段,而镜像是 alpine),且 pnpm 会读 packageManager 字段自动降级运行。

5.3 已完成：经 Caddy 独立站点访问 partner-service，health/admin 与 postMessage 握手均通过；
完整生产镜像构建属于发布环境验收，不再作为设计闭环阻塞。
## 范围决策：先一方二方，三方暂缓（2026-09-05 拍板）

**当前只做一方/二方场景，三方（外部合作方）后续再启动。** 三方方向已定：
**不接受成品交付，只接受源代码，由平台审计、构建、部署**——源码审计可扫出网调用与
数据落盘、构建期注入密钥（对方接触不到凭据）、默认禁止出网、存储由平台提供。
四条叠加后"私自留存并带走"的路径基本封闭，但对外表述用**可控/可审计/可追溯**，
不用"绝对安全"（审计不能穷尽、授权内的数据本就可用、合法通道可夹带）。

**这个决策带来一次优先级重排，比决策本身更重要**：之前按"防外包"论证的缺口，
剔除三方后有四条必须保留，因为它们**与信任级别无关**——
grant 作用域、幂等键由平台定（当前 `eventId` 由事件内容生成，能构造事件就能绕过）、
发放额度封顶、发放审计。这些在纯内部场景下同样会造成资损，构成候选变更
`platform-capability-constraints`。暂缓的是三方专属的三条：用户标识化名、
合作方数据托管、用户 token 转发缺口治理。

新增不变量第 8 条：**信任级别决定做不做，不决定要不要防**——判断一项安全约束该不该
现在做，问的是"内部模块出 bug 或被攻破时会怎样"，不是"外部方会不会作恶"。

安全文档两版：`docs/SECURITY_MODEL.md`（技术版，17 条攻击路径的攻击树）与
`docs/SECURITY_FOR_CUSTOMERS.md`（客户版，无术语）。**两版都逐项标注 ✅已上线/⏳规划中**，
客户版尤其重要——把规划中的说成已有的会构成商业风险。

## 架构压测与信任模型（2026-09-05 拍板）

用两个**未来确定要支撑**的场景压测现有 L0/L1/L2 分层——① 外包团队交付一个业务
服务；② 低代码/AI 生成页面。目的不是做这两件事，是验证架构是否合理。

**骨架成立**，四条经住了压测、不用动：服务目录"登记即接入"（两个场景的接入方式
都是登记一行数据，L0 零改动）、L0 不直接依赖 L2（停掉某服务只有它自己坏，验收判据
是架构天然给出的）、L2 只能 HTTP 消费 L1（外包物理上拿不到源码，隔离是结构性的）、
agent-service 先例（低代码作为"L1 通用能力 + 独立进程"有依据）。

**信任模型是空白的。** 现有分层的设计假设是"不同的**内部**团队"，外包（不可信的
代码提供方）和低代码（运营/AI 产出的 schema 是不受控输入）都突破了这个假设。
三处实证：

1. `ServiceTokenService` 是单一 `SERVICE_TOKEN_SECRET`，`issue(serviceKey)` 可对
   任意 serviceKey 签发——**持有密钥即可冒充平台任意服务**。防冒充那条 spec 的
   Scenario 前提写的就是"未持有正确的共享密钥"，密钥持有者不在防护范围内
2. `partner-service` 用 `DATABASE_USERNAME=root` 连同一个 `optimus` 库——
   "禁止跨业务 JOIN"这条边界规则在应用层是设计，**在数据层零强制**
3. 所有 L2 服务平等信任，架构里没有"这个服务能访问什么"的表达

**用户拍板三条**（→ 新变更 `platform-trust-model`，26 任务，排在阶段四）：
① service token 改每服务独立密钥；② 三方（外包）服务数据库隔离；
③ 需要信任分级，且**可访问什么必须是可配置的**——因此级别只给默认授权集，
`grants` 才是运行时权威判据。

**连带影响**：`platform-user-profile-query` 原先悬着的"要不要限定哪些服务能查全量
用户资料"**不再是待拍板项**——它不是特例判断，是信任分级的一个应用，答案由 grants
给出（`read-basic` / `read-full`）。该变更依赖关系随之改变，从阶段三挪到阶段四、
排在 trust-model 之后。主线编号整体重排为 9 个（见 ROADMAP §三）。

**已实施（2026-09-05，25/28）**：密钥模型改为 HKDF 派生（平台侧不存任何派生密钥，
服务目录表泄露不致身份沦陷）；`trust_level` + `grants` 两列落地并接进管理端
（三方标红）；`@RequireGrant` + `ServiceGrantGuard`；server-sdk 补
`deriveServiceSecret()` / `hasGrant()`；`docs/THIRD_PARTY_ONBOARDING.md` 接入指引
（派生命令已验证与测试向量一致）。两个包的派生实现由**共享 HKDF 测试向量**锚定，
任一边改算法两边测试同时红。测试：api 155/155、sdk 13/13、partner 110/110。
**真实环境验收已通过（2026-09-05，Docker + MySQL + api:8084）**：补列脚本落地、
冒充失败（持 A 密钥签 `sub=B` → `active:false`）、旧共享密钥模型确认失效、三方默认空
grants、**授权变更后同一 token 未重签即生效**、拼错 grant 被拒、改名不重置授权。
验收数据已清理（测试条目删除、admin 密码还原、目录回到 7 条）。剩台账与合并收尾。

顺带把 `platform-closed-loop` 3.4 收了 2/3：无 key 配置提示、限频 429 均在真实环境
验过；**真实生成摘要那条阻塞于本地无 AI key**，配置后可补。
本地 `.env` 原本缺 `SERVICE_TOKEN_SECRET`（`platform-service-token` 完成后没补，
.env 不入库），已补一个随机主密钥。

**实施中定下的三个前置问题**：① grant 校验两侧都要——api 内用装饰器、子服务用
SDK 的 `hasGrant()`，不是二选一；② 信任级别三级全定义，`second-party` 虽无实例但
定义成本为零、事后加值要改 migration；③ 主密钥轮换本期不做（在线服务仅 1 个），
**这是有意省略，服务变多后必须补**。

**架构调整中有一项暂不做**：`design-system` 现在在 `optimus-next/src/` 属 L0，
但低代码物料、外包 admin-app、未来 marketing admin-app 都要消费它——被多方依赖的
东西不该待在 L0。但抽包要先解决双栈问题（optimus-ui 是 React 18 + antd 5，
optimus-next 是 React 19 + Tailwind 4），**等第二个真实消费方出现时再做**
（⑧ 的 marketing admin-app），现在做是凭空猜。

## 本轮排期（2026-08-31 定）：服务身份能力完成，网关拓扑缺口已排期，进入环境与 SDK 接入阶段

extract-partner-service 完成后，顺势把"中台 vs 业务团队"的分层架构定了下来
（L0 接入层 / L1 中台基础能力层 / L2 业务领域服务层，四个业务域：营销/订单/
合伙人增长/商业合作）。据此拆出 8 个按依赖顺序排期的 openspec 变更（均已
`openspec validate` 通过，proposal/design/specs/tasks 四件套齐全）：

1. `platform-service-token` — 服务身份调用凭证（**已完成，OpenSpec 任务 11/11**）
2. `platform-environment-info` — 环境信息查询（根域名等）
3. `platform-client-sdk` — `@optimus/platform-client` 封装 + SDK 强约束
4. `embed-submenu` — 服务目录支持一个服务多子菜单
5. `platform-user-profile-query` — 跨服务用户资料查询（依赖①）
6. `platform-gateway-topology` — 生产网关拓扑修正（**新增，见下方说明**）
7. `extract-marketing-service` — 营销域物理拆分（依赖③⑥）
8. `extract-order-service` — 订单域物理拆分（依赖③⑥，晚于⑦）

**新增 `platform-gateway-topology` 的由来**：核查"是否具备统一网关""跨服务
身份能否透传"这两个问题时发现，唯一的生产网关配置（`Caddyfile` +
`docker-entrypoint.sh`）自项目初始化提交后**从未被修改过**，比 Multi-Zones、
agent-service、service-registry、extract-partner-service 全部更早。具体
会炸两处：① `/api/*` 硬编码转发到 optimus-api，拦在 optimus-next 自己的
服务目录驱动动态代理之前——partner-service 拆分完成后这条路径已经在生产
拓扑下失效（8084 早就没有那些路由了），Multi-Zones 的 zone 路径也会被
错误转发到 optimus-ui 而不是 optimus-next；② B 端 embed 管理页浏览器直接
打子服务自己的源（不经过网关），但 `docker-entrypoint.sh` 根本没有启动
partner-service（以及未来的 marketing-service/order-service/agent-
service/zone-activity），这些服务在生产环境里既没被启动也没暴露。每多拆
一个服务这个缺口就更深一次，现在（只有 partner-service 一个真实案例）是
修复成本最低的窗口，因此插入在 `extract-marketing-service` 之前。
`extract-order-service` design.md 里原本悬着的"支付回调地址网关侧配置"
Open Question 已归入本变更统一处理，不再单独悬空。

**范围决策已由用户拍板（可直接进入实施）**：① embed 管理页可达范围
**统一跟随管理后台整体**，不做内网/VPN-only 的差异化限定（原设计的
"内网/VPN-only"推荐方向已否掉，理由是会造成"权限够但因为不在 VPN 里
进不去某个具体页面"的可用性陷阱，`op_sys_service_registry` 因此不再
需要新增可达范围字段）；② **C 端确定不经过 Caddy**，`optimus-next`
自托管为直接入口，管理后台这条线保留精简版 Caddy（optimus-ui 静态站 +
固定转发 optimus-api），每个 embed 服务各自配一个公网子域名站点配置。
`openspec/changes/platform-gateway-topology/design.md` 已按此重写。

**交接文档见根目录 `HANDOFF.md`**（背景、已拍板的架构决策、依赖顺序、接手前必读的坑）。

**`platform-service-token` 已完成**：新增短期 service JWT、自省分支、服务目录
enabled 校验、server-sdk 签发/校验方法及文档。真实 HTTP 验收使用
partner-service 目录记录完成“签发 → active → 禁用后 inactive → 恢复后 active”，
API 13 套件/139 用例、server-sdk 9 用例全绿。当前未提供公开签发接口，服务通过
环境变量共享密钥本地签发；业务子服务的本地 guard 暂不切换，等真正消费 service
token 的业务接口出现后再接入。

上一段迭代（partner-service 迁移）的结论：单机微服务基建（服务目录+embed+
introspect+API代理）接一个真实业务模块（不是 demo）顺畅，核心链路直接复用
打通；embed 端 React 集成胶水代码值得抽进 `@optimus/admin-embed` 包，已作为
`platform-client-sdk` 变更的一部分排期。api+partner-service 全量单测
132+110 全绿，自动化闭环脚本 `verify-closed-loop.mjs` 33 项断言可长期复用。
详见 `openspec/changes/extract-partner-service/tasks.md` 第 8 组。

## 上一迭代：权限模型收紧为 fail-closed（2026-08-24 完成，已合 main）

数据表审计发现的权限缺口收权为一个独立迭代：全库精确扫描（正确识别
@ClientUserAuth/@AllowAnonymous/@AnonymousAuth/@RequireSuperAdmin 等六种
装饰器，排除误报）定位到 11 个 controller、53 个方法确实无权限声明，逐个
判定后全部处理：

- **最严重**：partner.controller.ts 的 update-mira/update-star——直接改
  合伙人积分余额/星级，此前零权限校验且是唯一入口（非内部服务回调）。
  收为 @RequireSuperAdmin（普通权限码可能被误发给运营角色，直接写积分/
  权益的操作不该有这个空间）
- **死代码陷阱**：partner.controller.ts 里 7 个 admin/* 路由与
  partner-admin.controller.ts 完全同路径，因模块注册顺序当前不可达，
  但只要注册顺序被无意调整就会复活成无保护路由——已删除
- **写操作零校验**：partner-admin（16 方法，冻结/改上级关系/改备注等，
  仅两个"清数据"方法有 SuperAdminGuard）、reward-claim-record 的
  Get()/Delete()（swagger 标"管理员"却无 @Perm）
- **读敏感数据零校验**：admin-order（全量订单）、appointment 的
  list/export（全量预约+手机号）、operation-log（全部管理行为）、
  external-task-admin（任务审核，关联积分发放）
- **新增权限码**（对齐前端菜单 routes.js 同名项，授予角色 1/2）：
  OrderManagement/Appointment/ConfigCenter/RewardClaimRecord/
  ActivityCenter/PartnerManagement/PartnerDataManagement/
  ExternalTaskReview/OperationLog
- **自服务豁免**：user-dictionary.controller.ts 按 req.user.id 读写自己的
  数据，标 @AllowNoPerm+注释（性质等同"改自己密码"，非漏洞）
- **guard 翻转**：unified-auth.guard.ts 的"未挂 @Perm 即放行"改为
  fail-closed（抛 403），新写的 ADMIN 模式接口必须显式声明
  @Perm/@AllowNoPerm/@RequireSuperAdmin 三选一
- **验证**：全库精确扫描确认零遗漏后才翻转；造角色3（零权限码）测试账号，
  18 个历史高危接口全部 403；改绑角色1（新码已授权）后同一 token 全部 200；
  @RequireSuperAdmin 接口对角色1（非超管 type）仍正确 403，证明两道门
  独立生效；api 153 测全绿（含更新后的 perm-check.spec.ts fail-closed 断言）
- 发现但不在本次范围：RolesGuard（旧守卫）的权限判断代码整段被注释掉，
  等同永远放行——因 UnifiedAuthGuard 是全局守卫先执行且更严格，不影响
  本次修复效果，但该文件本身是废弃代码，值得找机会清理

## 上一迭代：数据表规划审计（2026-08-24 完成，已合 main）

按"基础设施与业务数据隔离"思路全库审计（36 表 + 6 字典集合），修掉三处：

1. **dictionary/config.service 删除**——死代码（零调用方、库无数据），但它是现成的
   "AI 密钥/API Key 存字典"通道，一旦被用密钥就落进 DataCollections 可见的地方。
   密钥只走 env 注入，不进库
2. **备份接口收权**——backups/* 全员 @AllowNoPerm 裸奔（guard 里 AllowNoPerm 先于
   超管检查直接放行，注释却宣称"仅超管"），任何登录账号可下载整库备份。
   收为 @Perm("DatabaseBackup")，码 70/71 只发管理员角色
3. **短链管理收权**——/system/short-link CRUD 无任何权限标注（无标注默认放行）。
   收为 @Perm("ContentShortLink")（对齐前端菜单码），码 72/73

审计通过：op_biz_* 13 业务表专表+模块权限门；RBAC/日志/OSS/文章/文档/表单/i18n
专表且门齐；字典 6 集合全是业务内容数据（服务目录迁出后字典侧已无基础设施数据）。
"无标注接口默认拒绝"仍挂账——短链就是默认放行的实际受害者，做时以此为例。

## 前一迭代：服务目录迁专表（2026-08-24 完成，已合 main）

服务目录从字典集合行迁到专表 `op_sys_service_registry`（字段列化，key/path_prefix
DB 唯一索引）。动机：字典是业务数据的地盘，DataCollections 权限在数据集合页一个
删除就能端掉整个目录——**基础设施数据与业务数据物理隔离**，专表只有 ServiceOps
门后的接口能写，字典侧任何操作够不着。probe 改经 registry service 读目录；
消费视图/前端/agent/proxy 零改动。迁移脚本 db/migrate_registry_to_table.sql。

## 前一迭代：zone 路由动态化（2026-08-24 完成，已合 main）

zone 路由从 next.config 启动时 rewrites 迁到 src/proxy.ts：60s TTL 拉服务目录 +
stale-while-revalidate（目录不可达沿用旧表），**登记/启停 zone 约 1 分钟生效、
主站零重启**——之前评估里"变更需重启"的最大缺口已消。registry 同时加保留前缀
校验（/api /auth /embed 不可登记为 zone 前缀）。
遗留观察：zone SSR introspect 偶发失败静默降级为未登录（既有容错，刷新即恢复），
zone 变多后若成为可感知问题，考虑 introspect 加一次重试。

## 前一迭代：zone 共享登录收口（2026-08-24 完成，已合 main）

zone 未登录引导定为**跳转**：`/auth?redirect=` 回跳（同源校验：只收 `/` 开头且非 `//`，
防 open redirect；跨 zone 硬导航 window.location）。另两条通道已实现、浏览器验证过，
保留为资产不删：@optimus/auth-ui 共享包（同栈构建时，只发 dist，主站不暴露源码）、
/auth/login-embed iframe 通道（postMessage，异构/外部子应用）。
业务复杂到弹层体验值得时，再切共享包——届时 zone 只改 SignupPanel 一处。

## 前一迭代：zone-foundation（2026-08-24 完成，已合 main）

C 端 Multi-Zones 落地（微前端三模式的模式二）：

- 目录 entryType 加 `zone`（pathPrefix 单段小写、全域唯一）；`/api/public/zone-routes`
  匿名读口（消费方是 next server 进程无 token 可带，限频，生产网关可屏蔽收口）
- **管控落点**：服务状态页登记/启停 zone，optimus-next 启动时从目录拉路由表
  生成 rewrites（每 zone 三条：裸前缀/子路径/静态资产）；目录不可达回退空表不阻启动
- packages/zone-activity（8088）：basePath+assetPrefix 两行配置即成 zone；
  SSR 页实证登录态无缝（clientAccessToken cookie 同域直达，introspect client 分支，
  zone 零登录代码）与基础能力直通（集合数据直读）
- 纪律：跨 zone 链接用 a 标签；assetPrefix 约定 = pathPrefix + "-static"
- 存量瑕疵记录：public-i18n/public-dictionary 实际挂在双 /api 前缀下
  （controller 路径重复了全局前缀），公开接口硬化时统一；新接口一律裸路径

## 前一迭代：service-registry（2026-08-23 完成，已合 main）

服务目录 = 人与 AI 共用的接入面，探测/动态菜单/Agent 工具三个消费者的唯一事实源：

- `/system/services` CRUD（门 ServiceOps）：URL 校验（仅 http(s)/禁用户信息段/
  embed 必填 embedUrl），变更发 service.registered/updated/removed 审计事件
- 动态入口：目录 entryType=embed 条目 → 菜单项（照抄动态文档菜单模式）→
  固定宿主路由 /embed/:serviceKey → EmbedFrame 握手。**菜单是页面加载时拉取的,
  登记后已开页面需刷新**
- Agent 工具发现改读目录（tool-providers 最小披露），env 兜底；实测改 toolsPath
  不重启即生效。多 provider 各带自己的 base（baseUrl 语义 = API 根,可含路径前缀,
  拼接用字符串不用 new URL——绝对路径会吃掉 base 前缀）
- demo-activity 迁为目录动态接入，routes.js 静态节点下线（零代码接入实证）
- 踩坑：op_sys_dictionary 唯一键含 user_id,NULL 不判重,INSERT IGNORE 不幂等,
  seed 一律 NOT EXISTS 守护；集合 seed 不硬编码 id（会被环境后建集合占用）

## 上一迭代：service-ops + 周边（2026-08-23 完成，已合 main）

- 服务治理三件套：op_sys_service_event 事务性 outbox（id 即游标,双读语义）、
  ServiceProbe 15s 探测（状态内存态）、/metrics-lite 自采样 + 管理端服务状态页
- agent run 结束自动上报 agent.run.finished（fire-and-forget）
- 菜单收敛：下线"翻译管理"（与多语言管理撞车,嵌入样例角色由演示活动承担）
- 单测基线：public-article 测试修复对齐现实现;partner/points-engine 9 个
  init 即失衡的测试屏蔽（testPathIgnorePatterns,随迁移修复）——全量 148/148 绿,
  "全量绿"恢复为有效回归信号
- 环境教训：OrbStack 可能随会话中断自动退出；api 在库死期间启动会留下坏连接池
  的僵尸进程（症状是"系统尚未初始化"403）,清杀重启即愈

## 前一迭代：agent-tool-protocol（2026-08-23 完成，agent-foundation 三处定位修正）

1. **工具是代码不是数据**：agent-tools 数据集合废弃。工具由业务模块在代码里
   声明（`i18n.agent-tools.ts` / `dictionary.agent-tools.ts`，声明跟着实现走），
   经 `GET /system/agent/tools` 聚合暴露；agent-service 从 provider 端点列表
   拉取（TOOL_PROVIDER_URLS，默认 optimus-api，将来业务方服务可加入）
2. **翻译单路径**：单轮批量翻译（translateMissing）删除，管理页"AI 补全"
   按钮底层改为提交 agent-service 任务——"不覆盖人工译文"收敛回
   writeTranslation 一处实现
3. **运营语义剥离**：基座 system prompt 只剩通用执行原则，业务人格由
   /run 的 system 字段注入（i18n 按钮注入翻译助理人格）；控制台页定位为
   业务消费方

按钮语义说明：补全的目标语言 = 表格现有语言列（补齐矩阵），引入全新语言
走智能助理自然语言任务或编辑弹窗手填第一条。

## 上一迭代：agent-foundation（2026-08-23 完成，已合 main）

独立 agent-service（ESM 8087，pi-agent-core 引擎+OneRouter 三条 compat 教训）；
introspect 鉴权 + token 透传（Agent 以发起人身份行动）；轨迹 jsonl+控制台回放；
端到端实测自主翻译 4 调用 10s 级；停机不影响平台（解耦实证）。
**遗留**：pi 事件订阅是防御性 any 读取（agent-framework 换壳时消化）；
run 同步等待 ≤5min；多 Agent 编排待接 agent-framework。

## 上一迭代：i18n-foundation（2026-08-23 完成，已合 main）

多语言平台能力：op_sys_i18n_entry 单表（namespace+key→{locale:文案}），管理页
（动态语言列+AI 补全只填缺失）、公开读（zh-CN 回退）、client-sdk I18nSDK。
踩坑：docker exec mysql 写中文必须 --default-character-set=utf8mb4。
**遗留**：内容变体多语言未做。（iframe 版翻译工作台已于菜单收敛时下线）

## 上一迭代：platform-base-sdk（2026-08-23 完成，已合 main）

三个薄接入面：introspect（外部后端验 token）、@optimus/client-sdk（C 端抽包）、
@optimus/server-sdk、iframe 嵌入协议（@optimus/admin-embed + IframeApp）。
examples/demo-activity 全流程验收过。
连带修复 database-initializer 两处 queryRunner 泄漏（池干涸→守卫误判未初始化→全站 403）。
**遗留**：introspect 限频是单进程内存桶；admin-embed 未发 npm。

## 数据库连接（2026-08-22 结论，重要）

- mysql2 已升 3.23.4，但 **idleTimeout/maxIdle 闲置回收不能开**：满池并发后回收
  不完整，之后再来并发整池挂死（复现：10 并发→闲置 80s→再 10 并发全超时）。
  结论与复现记录在 `pool-keepalive.service.ts` 头注释
- **连接池医生已回归**（探测+8s 硬超时+整池重建），dev 环境池活性由它兜底
- `nest --watch` + `keepConnectionAlive: true` 会让坏池跨热重启存活，池医生会在
  45-90s 内自愈；遇到 "Database check timeout" 先等一分钟再判断

## 上一迭代：dynamic-form-foundation（2026-08-21 完成，已合 main）

动态表单：schema 定义 → 渲染 → 免登录填报 → 数据落库；智能生成 schema 草稿可用。
**遗留项（上公网前必须做）**：公开填报接口目前只有 IP 限频 + 体积上限两道闸，
暴露到公网前要加验证码或一次性 token。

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
