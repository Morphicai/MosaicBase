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
 * 服务连接传入 migrations 时默认关闭实体同步，显式执行 TypeORM migration。
 * 不带 migrations 的内存测试夹具仍可默认同步；调用方可显式指定 synchronize。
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
    synchronize?: boolean,
): TypeOrmModuleOptions {
    return {
        type: "better-sqlite3",
        database: process.env.SQLITE_DATABASE_PATH || defaultDatabasePath || "./data/database.sqlite",
        synchronize: synchronize ?? !migrations,
        ...(migrations ? { migrations } : {}),
    };
}
