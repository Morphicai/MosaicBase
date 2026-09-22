/**
 * TypeORM CLI 专用连接配置（database-migration-mechanism 变更新增）。
 *
 * 与 `packages/optimus-api/ormconfig.ts` 同一套设计，见该文件头注释；这里
 * 不重复展开，只列出本服务的差异点：`entities`/`migrations` 路径指向本服务
 * 自己的 `src/`，`fallbackSqlitePath` 对应本服务专属的 SQLite 文件路径
 * （与 `app.module.ts` 里 `createDatabaseConfig()` 的调用保持一致）。
 */
import "reflect-metadata";
import { createDatabaseConfig } from "@optimus/database-config";

const config = createDatabaseConfig({
    entities: [`${__dirname}/src/**/*.entity{.ts,.js}`],
    migrations: [`${__dirname}/src/migrations/*{.ts,.js}`],
    synchronize: false,
    fallbackSqlitePath: "./data/marketing-service.sqlite",
});

if (config.type === "better-sqlite3") {
    throw new Error(
        "TypeORM CLI 不支持对着 SQLite 零配置回退生成/执行迁移——" +
            "请设置 DATABASE_HOST（mysql）或 DATABASE_PROVIDER=postgresql 后重试。" +
            "SQLite 场景本身是一次性文件库，synchronize 固定为 true，不需要迁移。",
    );
}

module.exports = config;
