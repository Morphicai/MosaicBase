import type { TypeOrmModuleOptions } from "@nestjs/typeorm";
import { getMetadataArgsStorage } from "typeorm";

/**
 * 组装 PostgreSQL 引擎下的 `TypeOrmModuleOptions`。
 *
 * 职责边界（design.md「方向 (a)：Database_Config_Factory」一节）：
 * - 只负责连接参数与 postgres 引擎专属配置，不决定 `synchronize` 取值——
 *   该值完全来自调用方传入的 `synchronize` 参数，本函数内部**不**读取
 *   `DB_SYNCHRONIZE` 环境变量或任何 YAML 配置（Requirement 1.7）。
 * - 未传入 `synchronize` 时默认为 `false`，这是最安全的默认值
 *   （Requirement 1.8）。
 * - 不包含任何 mysql2 驱动专属的调优字段（`extra.enableKeepAlive`/
 *   `keepConnectionAlive`/`retryAttempts`/`retryDelay`/`connectTimeout`/
 *   `timeout` 等），PostgreSQL/pg 驱动有自己的连接池概念，不生搬 mysql
 *   的调优参数（Requirement 1.2）。
 * - `entities` 字段不在这里设置，由调用方在 factory 层合并。
 * - 不 import 任何 `@nestjs/config` 相关模块。
 */
export function buildPostgresConfig(
    synchronize?: boolean,
    migrations?: TypeOrmModuleOptions["migrations"],
): TypeOrmModuleOptions {
    // Match the portable migrations before TypeORM validates the application entities.
    // Each service process selects one provider, as in the SQLite metadata normalization.
    for (const { options } of getMetadataArgsStorage().columns) {
        if (options.type === "datetime") Object.assign(options, { type: "timestamp" });
        if (options.type === "tinyint") Object.assign(options, { type: "smallint" });
    }
    return {
        type: "postgres",
        host: process.env.POSTGRES_HOST || "localhost",
        port: parseInt(process.env.POSTGRES_PORT || "5432", 10),
        username: process.env.POSTGRES_USERNAME || "mosaic",
        password: process.env.POSTGRES_PASSWORD,
        database: process.env.POSTGRES_DATABASE || "mosaic",
        synchronize: synchronize ?? false,
        ...(migrations ? { migrations } : {}),
    };
}
