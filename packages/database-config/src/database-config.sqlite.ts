import { TypeOrmModuleOptions } from "@nestjs/typeorm";

/**
 * SQLite 分支的配置组装。
 *
 * 驱动包用 `better-sqlite3`（见 design.md Open Question 1），对应 TypeORM
 * 0.2.x `DatabaseType` 枚举里的 `"better-sqlite3"`，不是 `"sqlite"`——
 * `"sqlite"` 这个 type 值对应的是 TypeORM 内置的 `SqliteDriver`，它在运行时
 * `require("sqlite3")`（纯异步驱动包），跟 `better-sqlite3`（同步 API）是
 * 两个完全不同的 npm 包和两个不同的 TypeORM Driver 实现
 * （`typeorm/driver/DriverFactory.js` 里 `"sqlite"` 走
 * `SqliteDriver`、`"better-sqlite3"` 走 `BetterSqlite3Driver`，后者
 * `loadDependencies()` 里显式 `require("better-sqlite3")`）。如果这里继续
 * 写 `type: "sqlite"`，装了 `better-sqlite3` 也不会被用到，运行时反而会因为
 * 缺少 `sqlite3` 包而报 `DriverPackageNotInstalledError`。
 *
 * 不接受 synchronize 参数——SQLite 场景本身就是一次性文件库/内存库，不存在
 * "是否要自动同步" 的选择余地，固定为 true（Requirement 1.5）。接受一个永远
 * 会被忽略的参数是误导性 API，所以这里干脆不声明该参数。
 *
 * 不包含任何连接池/keepalive 配置——SQLite 是单文件本地数据库，没有连接池
 * 概念，这些字段对 SQLite provider 没有意义。
 *
 * `entities` 不在这里设置，由调用方在 factory 层合并（同 mysql/postgresql
 * 分支）。
 *
 * `defaultDatabasePath`：调用方（各服务）传入的专属默认文件路径，仅在
 * `SQLITE_DATABASE_PATH` 环境变量未设置时生效（环境变量优先级更高）。这个
 * 分支既可能是调用方显式选择 `DATABASE_PROVIDER=sqlite` 触发的，也可能是
 * `database-config.factory.ts` 里"零配置回退"（未配置任何外部数据库时自动
 * 回退到内置 SQLite）触发的——两种情况都需要一个服务专属路径，否则多个
 * 服务同时触发这个回退时会抢占同一个通用默认文件 `./data/database.sqlite`。
 */
export function buildSqliteConfig(
    defaultDatabasePath?: string,
    migrations?: TypeOrmModuleOptions["migrations"],
): TypeOrmModuleOptions {
    return {
        type: "better-sqlite3",
        database: process.env.SQLITE_DATABASE_PATH || defaultDatabasePath || "./data/database.sqlite",
        synchronize: true,
        // 接受并传递 migrations 字段以保持三分支接口一致（database-migration-mechanism
        // Decision 5）——sqlite 分支 synchronize 固定为 true，TypeORM 不会真的执行
        // 这里的迁移文件，但工厂层不应该因为某一分支不用就悄悄丢弃调用方传入的字段。
        ...(migrations ? { migrations } : {}),
    };
}
