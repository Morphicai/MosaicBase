/**
 * TypeORM CLI 专用连接配置（database-migration-mechanism 变更新增）。
 *
 * `app.module.ts` 用 `TypeOrmModule.forRootAsync()` + NestJS `ConfigService`
 * 异步组装连接参数，这套机制 TypeORM CLI（`typeorm migration:generate`/
 * `migration:run`/`migration:revert`）用不了——CLI 需要一个能同步 `require()`
 * 到的、导出 `ConnectionOptions` 的模块。这个文件就是那个入口，仅供 CLI 使用，
 * 不会被应用运行时 import。
 *
 * 复用 `@optimus/database-config` 的 `createDatabaseConfig()`，保证 CLI 连接
 * 到的库与应用运行时连接到的库是同一套解析逻辑（同样的环境变量、同样的三引擎
 * 分支判断），不需要在这里重复维护一份连接参数拼装代码。
 *
 * 只支持 mysql/postgresql 分支——SQLite 分支 `synchronize` 固定为 `true`
 * （Decision 5），本身不需要跑迁移，CLI 也没有意义对着它生成/执行迁移文件。
 */
import "reflect-metadata";
import { createDatabaseConfig } from "@optimus/database-config";

const config = createDatabaseConfig({
    entities: [`${__dirname}/src/**/*.entity{.ts,.js}`],
    migrations: [`${__dirname}/src/migrations/*{.ts,.js}`],
    synchronize: false,
    fallbackSqlitePath: "./data/optimus-api.sqlite",
});

if (config.type === "better-sqlite3") {
    throw new Error(
        "TypeORM CLI 不支持对着 SQLite 零配置回退生成/执行迁移——" +
            "请设置 DATABASE_HOST（mysql）或 DATABASE_PROVIDER=postgresql 后重试。" +
            "SQLite 场景本身是一次性文件库，synchronize 固定为 true，不需要迁移。",
    );
}

module.exports = config;
