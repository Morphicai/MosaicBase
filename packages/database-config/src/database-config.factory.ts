import type { TypeOrmModuleOptions } from "@nestjs/typeorm";
import { buildMysqlConfig } from "./database-config.mysql";
import { buildPostgresConfig } from "./database-config.postgresql";
import { buildSqliteConfig } from "./database-config.sqlite";
import { fixupSqliteAutoIncrementPrimaryKeyTypes } from "./database-config.sqlite-primary-key-fixup";

/**
 * `createDatabaseConfig()` 的调用方入参。
 *
 * 设计原则（design.md「方向 (a)：Database_Config_Factory」一节）：工厂
 * 绝不替调用方决定这些字段的值——三个服务（optimus-api/partner-service/
 * marketing-service）在这些字段上的现状本来就不同，共享包假设一个通用
 * 逻辑会导致迁移后行为回归（Requirement 5.3）。
 */
export interface DatabaseConfigOptions {
    /** 各服务自己的 entity 路径，永远是调用方专属的，工厂不猜测 */
    entities: TypeOrmModuleOptions["entities"];
    /**
     * 该服务自己的 migration 文件路径（`database-migration-mechanism`
     * 变更新增）。各服务必须显式传入自己的路径，工厂不做任何跨服务假设——
     * 与 `entities` 字段的现有设计原则一致：四个服务（optimus-api/
     * order-service/partner-service/marketing-service）各自维护独立的
     * migrations 目录，互不干扰，不做集中管理。
     *
     * sqlite 分支即使 `synchronize` 固定为 `true`（见下），仍然接受并
     * 传递这个字段以保持接口一致，即使当前不会被 TypeORM 用到（sqlite
     * 场景本身是一次性文件库/内存库，不需要迁移）。
     */
    migrations?: TypeOrmModuleOptions["migrations"];
    /** 可选：optimus-api 传 SentryTypeOrmLogger，其余两个服务省略 */
    logger?: TypeOrmModuleOptions["logger"];
    /**
     * 是否自动同步 entity 定义到数据库 schema。必须由调用方显式传入，
     * 不由 Database_Config_Factory 内部决定——三个服务现状对这个值的
     * 决策逻辑完全不同（optimus-api 按环境变量+环境区分默认值，
     * partner-service/marketing-service 硬编码 false），共享包不能
     * 假设一个通用逻辑，否则会导致迁移后行为回归（Requirement 1.7）。
     *
     * mysql/postgresql 分支下未传时默认 false（Requirement 1.8），这是
     * 最安全的默认值。
     *
     * 例外：当 provider 解析为 "sqlite" 时，Database_Config_Factory
     * 忽略这个传入值，强制使用 true（见 Requirement 1.5，这是 SQLite
     * 场景本身的特性决定的，不受调用方影响）。
     */
    synchronize?: boolean;
    /**
     * 该服务在 sqlite 分支下使用的默认文件路径——不管走到 sqlite 分支的
     * 原因是调用方显式设置了 `DATABASE_PROVIDER=sqlite`，还是"零配置回退"
     * （未配置任何外部数据库时自动回退，见 `resolveDatabaseProvider`），
     * 都会用这个路径作为默认值。`SQLITE_DATABASE_PATH` 环境变量优先级更高，
     * 设置了就用环境变量的值，这个字段只在环境变量未设置时兜底。
     *
     * 三个服务如果同时落在 sqlite 分支（无论是显式选择还是零配置回退），
     * 必须各自传入不同的路径，否则会抢占同一个通用默认文件
     * （`./data/database.sqlite`），出现互相踩踏的问题。
     */
    fallbackSqlitePath?: string;
}

/**
 * 按 `DATABASE_PROVIDER` 环境变量分支组装 `TypeOrmModuleOptions`。
 *
 * 合并顺序刻意保持与 design.md 示意代码一致：`{ ...base, entities:
 * options.entities, ...(options.logger ? { logger: options.logger } : {}) }`
 * ——`entities` 永远覆盖 `base` 里可能存在的同名字段（目前三个 builder 都
 * 没设置 entities，这一步当前是安全的，但顺序仍要保持一致，防止未来
 * builder 改动引入隐藏 bug）；`logger` 只有传了才合并进去，不传就不出现在
 * 返回对象里（避免出现 `logger: undefined` 这种可能被 TypeORM 误判为
 * "传了一个 undefined logger" 的情况）。
 *
 * sqlite 分支额外调用 `fixupSqliteAutoIncrementPrimaryKeyTypes()`
 * （见该函数头注释）——修复自增主键列在 SQLite 下因 `type: "bigint"` 等
 * 数值类型别名导致的 `AUTOINCREMENT is only allowed on an INTEGER
 * PRIMARY KEY` 建表错误。只在 provider 真正解析为 "sqlite" 时调用，不
 * 影响 mysql/postgresql 分支。
 */
export function createDatabaseConfig(options: DatabaseConfigOptions): TypeOrmModuleOptions {
    const provider = resolveDatabaseProvider(process.env.DATABASE_PROVIDER, process.env.DATABASE_HOST);
    const base = (() => {
        switch (provider) {
            case "postgresql":
                return buildPostgresConfig(options.synchronize, options.migrations); // Requirement 1.7/1.8
            case "sqlite":
                fixupSqliteAutoIncrementPrimaryKeyTypes(); // 见 database-config.sqlite-primary-key-fixup.ts 头注释
                return buildSqliteConfig(options.fallbackSqlitePath, options.migrations); // synchronize 固定 true，见 Requirement 1.5
            case "mysql":
            default:
                return buildMysqlConfig(options.synchronize, options.migrations); // 含 keepalive 调优，三服务共用；Requirement 1.7/1.8
        }
    })();
    return {
        ...base,
        entities: options.entities,
        ...(options.logger ? { logger: options.logger } : {}),
    };
}

/**
 * 解析生效的数据库引擎。
 *
 * 优先级：
 * 1. `DATABASE_PROVIDER` 显式设置为 `"postgresql"`/`"sqlite"` → 用该值
 * 2. `DATABASE_PROVIDER` 显式设置为其它非法值（既不是上面两个，也不是
 *    `"mysql"`）→ 打警告，回退 `"mysql"`（Requirement 1.4，现状行为不变）
 * 3. `DATABASE_PROVIDER` 未设置：
 *    a. 若 `DATABASE_HOST` 也未设置 → 判定用户没有配置任何外部数据库，
 *       零配置回退到内置 SQLite（`"sqlite"`）——这是新增的兜底行为
 *    b. 若 `DATABASE_HOST` 已设置 → 判定用户配置了外部 MySQL（只是没
 *       显式声明 `DATABASE_PROVIDER`），维持现状回退到 `"mysql"`，不打警告
 *
 * **关键约束（"不能被偶尔连不上掩盖"）**：这个判定只看两个环境变量是否
 * *存在*，不做任何网络连接尝试、不捕获任何连接异常。连接失败（网络抖动、
 * 数据库临时不可用等）永远发生在 TypeORM 内部的连接阶段，不会经过这个
 * 函数——这里判定的是"用户有没有配置"，不是"配置的库能不能连上"。哪怕
 * `DATABASE_HOST` 指向一个当前连不上的地址，只要它被设置了，这里就依然
 * 判定为"配置了外部数据库"，继续走 mysql 分支，让 TypeORM 自己的 retry
 * 机制去处理连接问题——不会因为一次连接失败就静默切换到 SQLite。
 */
function resolveDatabaseProvider(
    rawProvider: string | undefined,
    rawDatabaseHost: string | undefined,
): "mysql" | "postgresql" | "sqlite" {
    if (rawProvider === "postgresql" || rawProvider === "sqlite") return rawProvider;
    if (rawProvider && rawProvider !== "mysql") {
        console.warn(`[database-config] Invalid DATABASE_PROVIDER value: ${rawProvider}, falling back to "mysql"`);
        return "mysql"; // Requirement 1.4
    }
    // rawProvider 为 undefined 或显式 "mysql"：
    if (!rawProvider && !rawDatabaseHost) {
        // 用户完全没有配置任何数据库连接信息（DATABASE_PROVIDER 和
        // DATABASE_HOST 都没设置）——零配置场景，回退到内置 SQLite。
        console.warn(
            '[database-config] Neither DATABASE_PROVIDER nor DATABASE_HOST is configured, falling back to built-in SQLite. Set DATABASE_PROVIDER or DATABASE_HOST explicitly to use an external database.',
        );
        return "sqlite";
    }
    return "mysql";
}
