# Design Document: database-resilience-abstraction（方向 a 多引擎切换）

## Overview

本设计交付 `docs/INFRASTRUCTURE_ABSTRACTION.md` §五开放问题 2 的方向 (a)：

- **多实现可切换**：`optimus-api` 把硬编码的 `type: "mysql"` 收敛成一个按
  `DATABASE_PROVIDER` 环境变量分支的 `Database_Config_Factory`，新增
  PostgreSQL、SQLite 两个可选引擎，并把现有 28 个 entity 里对 MySQL 专属
  列类型的依赖改造成跨引擎可移植的写法

> **方向 (b)（隔离强制）本轮明确不做**，用户要求留到以后再考虑。已经过
> 完整讨论的设计（Service_Db_Account、Table_Ownership_Map、GRANT 机制、
> `setup-db-isolation.mjs`/`verify-db-isolation.mjs` 脚本设计）移到本文档
> 末尾"未来方向（暂缓）"一节保留，不删除——以后真要做时直接从那里接着走。

**与 `cache-provider-abstraction` 的关键差异——共享的是配置代码,不是运行
实例**：缓存需要把"同一份运行中的 Cache_Service 实例"暴露给多个消费者
（跨进程共享状态），所以要新建 `ICacheService` 接口 + Registry + HTTP 层。
数据库这边，三个服务从来都不共享同一个连接实例——每个服务各自建立自己的
TypeORM 连接，这本来就是对的（微服务"各自拥有数据访问"的标准做法，用户
已经确认过这一点："直连只是因为当前没有标准的，只是为了省资源用同一个
数据库"——直连本身没错，错的是"怎么配置这个直连"这段代码从来没有被
共享过，三个服务各自复制粘贴，现状审计证实这已经导致真实漂移
（marketing-service 缺失 keepalive 配置）。所以这次要共享的是
**配置组装逻辑**（`Database_Config_Factory`），发布成独立 workspace 包
`@optimus/database-config`，三个服务各自 `import` 它、各自调用、各自拿到
一份独立的 `TypeOrmModuleOptions`，然后各自建立自己独立的连接——包是共享的，
连接实例不是。

本 spec 真正需要抽象的只有两处：①`TypeOrmModuleOptions` 的组装过程
（现在三份，收敛成一份共享代码，供三个服务各自调用）；②少数直接依赖
MySQL 原生列类型语义的 entity 字段定义（只影响 optimus-api，子应用的
entity 不在本 spec 的审计范围内）。

## Architecture

### 方向 (a)：Database_Config_Factory ——独立 workspace 包，三服务共用

```
packages/database-config/                （新增：独立 workspace 包，对齐
├── package.json                          @optimus/cache-contract 的模板：
├── tsconfig.json                          package.json 的 name/main/types/
├── src/                                   publishConfig 字段一致）
│   ├── database-config.factory.ts       （createDatabaseConfig(options) → TypeOrmModuleOptions）
│   ├── database-config.mysql.ts         （mysql 分支，含连接池/keepalive 调优——
│   │                                       现在只写一次，三个服务都受益）
│   ├── database-config.postgresql.ts    （postgresql 分支）
│   ├── database-config.sqlite.ts        （sqlite 分支，无连接池概念）
│   └── index.ts
└── __tests__/
    └── database-config.factory.test.ts
```

```ts
// database-config.factory.ts（示意，不是最终实现）
export interface DatabaseConfigOptions {
    /** 各服务自己的 entity 路径，永远是调用方专属的，工厂不猜测 */
    entities: TypeOrmModuleOptions["entities"];
    /** 可选：optimus-api 传 SentryTypeOrmLogger，其余两个服务省略 */
    logger?: TypeOrmModuleOptions["logger"];
    /**
     * 是否自动同步 entity 定义到数据库 schema。必须由调用方显式传入，
     * 不由 Database_Config_Factory 内部决定——三个服务现状对这个值的
     * 决策逻辑完全不同（optimus-api 按环境变量+环境区分默认值，
     * partner-service/marketing-service 硬编码 false），共享包不能
     * 假设一个通用逻辑，否则会导致迁移后行为回归。
     *
     * mysql/postgresql 分支下未传时默认 false（Requirement 1.8），这是
     * 最安全的默认值。
     *
     * 例外：当 provider 解析为 "sqlite" 时，Database_Config_Factory
     * 忽略这个传入值，强制使用 true（见 Requirement 1.5，这是 SQLite
     * 场景本身的特性决定的，不受调用方影响）。
     */
    synchronize?: boolean;
}

export function createDatabaseConfig(options: DatabaseConfigOptions): TypeOrmModuleOptions {
    const provider = resolveDatabaseProvider(process.env.DATABASE_PROVIDER);
    const base = (() => {
        switch (provider) {
            case "postgresql":
                return buildPostgresConfig(options.synchronize); // Requirement 1.7/1.8
            case "sqlite":
                return buildSqliteConfig(); // synchronize 固定 true，见 Requirement 1.5
            case "mysql":
            default:
                return buildMysqlConfig(options.synchronize); // 含 keepalive 调优，三服务共用；Requirement 1.7/1.8
        }
    })();
    return { ...base, entities: options.entities, ...(options.logger ? { logger: options.logger } : {}) };
}

function resolveDatabaseProvider(raw: string | undefined): "mysql" | "postgresql" | "sqlite" {
    if (raw === "postgresql" || raw === "sqlite") return raw;
    if (raw && raw !== "mysql") {
        logger.warn(`[database-config] Invalid DATABASE_PROVIDER value: ${raw}, falling back to "mysql"`);
    }
    return "mysql"; // Requirement 1.4
}
```

`entities` 强制要求调用方显式传入（Requirement 5.3）——这是"工厂绝对
不能替调用方决定"的部分之一，三个服务的 entity 路径各不相同，硬编码进共享包
就会立刻打破共享的意义。`logger` 同理设计成可选透传：`optimus-api` 传
`SentryTypeOrmLogger`，`partner-service`/`marketing-service` 不传，工厂
不对"谁需要 Sentry"做任何假设。

`synchronize` 属于同一类"工厂不能替调用方决定"的字段（Requirement 1.7/
5.3）：`buildMysqlConfig()`/`buildPostgresConfig()` 内部**不**读取
`DB_SYNCHRONIZE` 环境变量或任何 YAML 配置来决定这个值，只接受调用方通过
`options.synchronize` 传入的值原样使用。这条设计决策的边界收窄了共享包的
职责范围：`buildMysqlConfig()`/`buildPostgresConfig()` 只负责"组装连接参数
和引擎专属调优参数（连接池/keepalive 等）"，"要不要自动同步 schema"这个
决策权始终留在调用方——三个服务现状对这个值的决策逻辑本来就不同
（optimus-api 按 `DB_SYNCHRONIZE` 环境变量+环境区分默认值解析，
partner-service/marketing-service 硬编码 `false`），共享包不应该假设一个
通用逻辑，否则会把 partner-service/marketing-service 从"迁移前永远
`false`"变成"迁移后 dev 环境下默认 `true`"，这是一次真实的行为回归
（违反 Requirement 5.5）。`sqlite` 分支是唯一例外：`buildSqliteConfig()`
忽略调用方传入的 `synchronize` 值，始终固定为 `true`（Requirement 1.5），
因为 SQLite 场景本身就是一次性文件库/内存库，不存在"是否要自动同步"的
选择余地。


### 追加能力：零配置回退到内置 SQLite（2026-09-17，用户后续要求）

`resolveDatabaseProvider()` 在原有三分支逻辑之上新增了一条前置判定：

- `DATABASE_PROVIDER` 未设置 **且** `DATABASE_HOST` 也未设置 → 判定用户
  完全没有配置任何数据库连接信息，自动回退到内置 SQLite（`better-sqlite3`）
- `DATABASE_PROVIDER` 未设置但 `DATABASE_HOST` 已设置 → 维持现状，回退到
  mysql（不受影响，这是本次改动前就有的行为）
- `DATABASE_PROVIDER` 显式设置为任何值（合法或非法）→ 维持现状不变

**关键约束**：这个判定只检查两个环境变量是否*存在*，不做任何网络连接尝试、
不捕获任何连接异常。"用户没有配置数据库"和"用户配置的数据库暂时连不上"
是两件完全不同的事——后者必须继续走 TypeORM 自身的连接重试机制处理，绝不能
被这个回退逻辑掩盖或替代，否则会把一次真实的连接故障伪装成"看起来正常
运行"的假象（数据静默写入了本地 SQLite 文件，而不是预期的外部数据库）。

`DatabaseConfigOptions` 新增可选字段 `fallbackSqlitePath`：调用方（各服务）
在落到 sqlite 分支时使用的默认文件路径（`SQLITE_DATABASE_PATH` 环境变量
优先级更高）。三个服务都需要传入各自专属的路径（`optimus-api.sqlite`/
`partner-service.sqlite`/`marketing-service.sqlite`），否则同时触发回退时
会抢占同一个通用默认文件。

同时修复了 `optimus-api` 侧一个此前未被验证覆盖的问题：`app.module.ts`
原来无条件用 YAML 里的 `dbConfig`（mysql 专属的 host/port/username/
password 等）覆盖 `createDatabaseConfig()` 的返回结果——这意味着一旦
`DATABASE_PROVIDER` 被设成非 mysql（或触发了这次新增的零配置回退），
这段 YAML 覆盖仍会把 mysql 连接参数错误地糊到 postgres/sqlite 配置上。
现在只有当 `createDatabaseConfig()` 解析出的引擎确实是 `mysql` 时才展开
`dbConfig`。

> 这里刻意用 `switch`，不是"开放 Registry"。参照
> `docs/INFRASTRUCTURE_ABSTRACTION.md` §九的判断依据：TypeORM 支持的引擎是
> 固定枚举，不存在运行时新增一种引擎的需求，是"纵向替换里配置分支"的场景，
> Registry 会是过度设计。

**三个服务各自怎么消费**（Requirement 5.2）：

```ts
// packages/optimus-api/src/app.module.ts（示意）
// synchronize 保持现状逻辑：自己解析 dbConfig.synchronize（来自 YAML/
// DB_SYNCHRONIZE 环境变量），显式传给工厂——不是"不传等着工厂猜"
useFactory: () => createDatabaseConfig({
    entities: [`${__dirname}/**/*.entity{.ts,.js}`],
    logger: new SentryTypeOrmLogger(),
    synchronize: dbConfig.synchronize,
})

// packages/partner-service/src/app.module.ts（示意）
// synchronize: false 是显式声明"现状就是 false"，不是省略不传
useFactory: () => createDatabaseConfig({
    entities: [`${__dirname}/**/*.entity{.ts,.js}`],
    synchronize: false,
})

// packages/marketing-service/src/app.module.ts（示意，顺带修好 keepalive 缺口）
// 同 partner-service，显式传 false，保持迁移前后行为不变
useFactory: () => createDatabaseConfig({
    entities: [`${__dirname}/**/*.entity{.ts,.js}`],
    synchronize: false,
})
```

三个服务读同一套环境变量名（`DATABASE_HOST`/`DATABASE_PORT`/
`DATABASE_USERNAME`/`DATABASE_PASSWORD`/`DATABASE_NAME`/`DATABASE_PROVIDER`），
这本来就是现状（三个服务的 `.env.example` 已经用的是同一套变量名），共享
包不需要引入新的命名约定。

`app.module.ts` 改动范围：`TypeOrmModule.forRootAsync` 的 `useFactory` 里，
把现在直接内联的 mysql 专属对象字面量，替换成 `createDatabaseConfig()`
调用——这是本 spec 对 `app.module.ts` 唯一的改动点。

### 方向 (a)：列类型改造（Requirement 2）

| 现状 | 改造后 | 风险等级 |
|---|---|---|
| `@Column({ type: "json" })` | `@Column({ type: "simple-json" })` | 见下方"数据迁移风险"一节 |
| `@Column({ type: "enum", enum: [...] })` | `@Column({ type: "simple-enum", enum: [...] })` | 低——simple-enum 底层是字符串比较，取值集合语义不变 |
| `@Column({ type: "tinyint", width: 1 })`（用作布尔） | `@Column({ type: "boolean" })` | 低——三种引擎都原生支持 boolean，TypeORM 自动映射 |
| `datetime(6)`（微秒精度） | 不改动，三种引擎 TypeORM 均支持 `datetime`/`timestamp`，精度差异记录为已知限制，不阻塞交付 |

**数据迁移风险（`simple-json`/`simple-enum` 最需要谨慎的一点）**：
`json`→`simple-json` 改变的不只是 TypeScript 层面的类型标注，是**物理存储
格式**——MySQL 原生 `json` 列存的是数据库自己校验过的 JSON 二进制/文本，
`simple-json` 存的是 TypeORM 在应用层 `JSON.stringify()` 后当成普通
`text`/`varchar` 写入。对于**全新建表**（SQLite/PostgreSQL 场景走
`synchronize: true` 建表验证）没有任何风险；但对于**MySQL 生产库里已经有
数据的 23 个 JSON 字段**，直接改 entity 定义需要先判定该字段有没有被用
原生 JSON 查询过（`JSON_EXTRACT` 等），有则列入高风险清单不动，见
Column_Compatibility_Audit（Requirement 2.4/2.5，任务分解见 tasks.md 任务 1）。

## Configuration

新增环境变量：

```bash
# --- optimus-api：方向 (a) 引擎选择 ---
DATABASE_PROVIDER=mysql        # "mysql"（默认）| "postgresql" | "sqlite"

# 仅 DATABASE_PROVIDER=sqlite 时生效
SQLITE_DATABASE_PATH=./data/optimus-api.sqlite   # 或 ":memory:"

# 仅 DATABASE_PROVIDER=postgresql 时生效
POSTGRES_HOST=localhost
POSTGRES_PORT=5432
POSTGRES_USERNAME=optimus
POSTGRES_PASSWORD=
POSTGRES_DATABASE=optimus
```

三个服务运行时的 `DATABASE_HOST`/`DATABASE_PORT`/`DATABASE_USERNAME`/
`DATABASE_PASSWORD`/`DATABASE_NAME` 环境变量本来就存在（现状即如此），
不受本 spec 影响——账号本身是否要从共用 `root` 换成各自独立账号，是
"未来方向（暂缓）"里方向 (b) 的范围，不是本 spec 现在处理的。

SQLite 驱动包待定（`better-sqlite3` 倾向，见 Open Question 1）。

## Testing Strategy

1. `database-config.factory.test.ts`（`@optimus/database-config` 包内，
   对齐 `@optimus/cache-contract` 用 `node:test` 而非 Jest 的既有约定）：
   直接构造测试，验证三个 provider 分支（mysql 默认/显式/postgresql/sqlite/
   非法值回退），断言 postgresql/sqlite 分支返回值里不包含 mysql2 专属
   字段、且 `entities`/`logger` 透传正确——不需要真实数据库连接
2. Column_Compatibility_Audit 的产出是一份清单文档（`column-audit.md`），
   不是测试
3. Requirement 4.3/4.4 的端到端验证：分别对 SQLite（`:memory:`）和一个真实
   PostgreSQL 实例（本地 Docker 临时起一个，验证完可丢弃）做"新建 → 读取 →
   更新 → 删除"，覆盖至少一个改造过列类型的 entity

## Open Questions（留给实施者确认，不是遗漏）

1. **SQLite 驱动包选哪个**：`better-sqlite3`（同步 API，通常性能更好，
   原生模块需要编译）还是 `sqlite3`（纯异步，历史更久，同样是原生模块）？
   倾向 `better-sqlite3`，除非遇到编译环境问题
2. **Column_Compatibility_Audit 具体覆盖哪 23 个 JSON 字段、每个字段的
   风险判定结果**——任务阶段产出的具体清单，设计阶段先立规则
3. **PostgreSQL 场景下的 schema 初始化方式**：现有种子 SQL 是纯 MySQL 语法，
   本 spec 明确不做"引擎无关迁移改造"。Requirement 4.4 的 PostgreSQL 验证
   打算临时用 `synchronize: true` 建表来证明 entity 能在 PG 下工作，但这
   不是"PostgreSQL 生产可用"的完整故事——真正要在生产用 PostgreSQL，仍然
   需要一套 PostgreSQL 版本的 schema 初始化脚本，这是一个未解决的、留给
   "生产环境是否真的切换到 PostgreSQL"那个更大决策（已列入"已知不在本 spec
   范围内"）时才需要解决的问题
## 新增一方服务的范式（Requirement 6）

`@optimus/database-config` 不是"这次给两个现有子应用做了这件事"，是往后
任何新增一方服务的**唯一标准做法**——`scripts/check-sdk-usage.mjs` 头
注释里已经写过完全同构的一条道理："文档里写'要复用'不够，下一个新服务
大概率还会再发明一次轮子"，这正是 marketing-service 丢失 keepalive 配置
的真实教训。

**和 `docs/THIRD_PARTY_ONBOARDING.md` 的边界，刻意分开写清楚**：那份文档
管的是**三方/外包服务**，规则方向完全相反且是硬约束——"三方服务必须用
自己独立的数据库实例，不共用 `optimus` 库"（§四）。本 spec 的范式只适用
于**一方服务**（活在本 monorepo、本来就该共用平台数据库实例的服务）。
两条规则服务的对象不同，不是矛盾，混着读会以为规则自相矛盾。

> 原本这里还有"新服务必须建自己的 Service_Db_Account"这一半范式，随
> 方向 (b) 一起移到下方"未来方向（暂缓）"——账号隔离机制本身还没做，
> 没有账号体系可以要求新服务遵循。

## 未来方向（暂缓）：隔离强制（方向 b）

用户明确要求本轮不做，留到以后再考虑。以下设计已经过完整讨论，保留供
未来直接使用，不需要重新调研——对应 requirements.md 末尾同名一节的详细
版本。

**核心机制**：不是"每服务一个独立数据库"（物理拆库/拆 schema），而是
"同一个数据库/schema，但每个服务用不同的账号连接，账号的 GRANT 权限限定在
它拥有的表"（Service_Db_Account + Table_Ownership_Map）。选这个机制而不是
拆库，是因为现状审计确认表所有权已经天然分离、零跨表引用——用表级 GRANT
就能达到"物理拒绝跨业务访问"的目标，不需要先做一次痛苦的数据/schema 迁移。

**账号怎么建**：`packages/optimus-api/scripts/setup-db-isolation.mjs`
——不是 `.sql` 种子文件（参照 `scripts/dev-seed-role-account.mjs` 的既有
原则："种子文件要进仓库，而账号密码不该进仓库"）。密码从
`OPTIMUS_API_DB_PASSWORD`/`PARTNER_SERVICE_DB_PASSWORD`/
`MARKETING_SERVICE_DB_PASSWORD` 三个环境变量读取，`need()` 校验齐全，
GRANT 语句（哪个账号能碰哪些表）作为公开逻辑硬编码在脚本源码里。
`optimus-api` 用数据库级通配 GRANT（`optimus.*`，不收紧，自动覆盖未来
新增表）；子应用逐表列举（默认拒绝新表访问）。

**隔离验证必须是真实连接尝试，不是配置审查**：
`packages/optimus-api/scripts/verify-db-isolation.mjs`——直接用受限账号
凭据连接数据库，尝试查询不属于自己的表，断言这次查询被数据库拒绝（权限
错误），而不是断言"GRANT 语句看起来写对了"。这是本仓库已经确立的验证
哲学——cache-provider-abstraction 的 `has()` bug 就是"配置/mock 看起来
对但实际没打通"的活教训。

**GRANT 清单漂移风险**：子应用新增一张表时必须记得同步加一条 GRANT，这是
一个真实的持续维护点。建议参照 `check-perm-codes.mjs` 的模式新增
`scripts/check-db-grants.mjs`，扫描子应用的 `*.entity.ts` 提取表名，对照
`setup-db-isolation.mjs` 里硬编码的 GRANT 表名列表，缺失则 CI 报错。

**SQLite 场景**：没有账号/权限概念，隔离靠"每个服务一个独立文件"这个更
朴素的机制。

**和 `check-sdk-usage.mjs` 现有"跨业务域 `@InjectRepository`"规则的关系**
——互补，不是重复：那条规则自己的头注释承认了盲区——"原生 SQL 跨表 JOIN
别人的表……要 SQL 级分析，仍然靠评审"。GRANT 隔离是在数据库引擎层面兜底
这个静态分析天然覆盖不到的盲区。

**遗留的 Open Question（未来实施时需要确认）**：
- `optimus_api_svc` 要不要也放弃字面意义上的 `root`——只要求它保留全部
  表访问权限，不要求它必须不是 `root`，但从最小权限原则出发倾向也做成
  专属账号（数据库级通配 GRANT，而非 MySQL 超级用户）
- `setup-db-isolation.mjs` 怎么接入 dev 环境——倾向手动按需运行（同
  `dev-seed-role-account.mjs` 现状），不写进 `docker-compose.dev.yml`
  的自动化流程
