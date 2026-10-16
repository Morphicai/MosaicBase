/**
 * TypeORM CLI 专用连接配置（database-migration-mechanism 变更新增）。
 *
 * `app.module.ts` 用 `TypeOrmModule.forRootAsync()` + NestJS `ConfigService`
 * 异步组装连接参数，这套机制 TypeORM CLI（`typeorm migration:generate`/
 * `migration:run`/`migration:revert`）用不了——CLI 需要一个能同步 `require()`
 * 到的、导出 `ConnectionOptions` 的模块。这个文件就是那个入口，仅供 CLI 使用，
 * 不会被应用运行时 import。
 *
 * 复用 `@mosaic-base/database-config` 的 `createDatabaseConfig()`，保证 CLI 连接
 * 到的库与应用运行时连接到的库是同一套解析逻辑（同样的环境变量、同样的三引擎
 * 分支判断），不需要在这里重复维护一份连接参数拼装代码。
 *
 * 三种 SQL provider 均通过相同的 TypeORM migration 命令升级。
 */
import "reflect-metadata";
import { createDatabaseConfig } from "@mosaic-base/database-config";

const config = createDatabaseConfig({
    entities: [`${__dirname}/src/**/*.entity{.ts,.js}`],
    migrations: [`${__dirname}/src/migrations/*{.ts,.js}`],
    synchronize: false,
    fallbackSqlitePath: "./data/optimus-api.sqlite",
});

module.exports = config;
