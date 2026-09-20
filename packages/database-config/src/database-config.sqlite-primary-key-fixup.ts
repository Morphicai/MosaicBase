import { getMetadataArgsStorage } from "typeorm";

/**
 * SQLite 分支专属修复：把自增主键列的数值类型别名统一改写为 TypeORM 能在
 * SQLite 下正确处理的形式，只在这个函数被调用时执行一次，且只影响 SQLite
 * 分支——不修改 entity 源码，不影响 mysql/postgresql 分支的运行时行为。
 *
 * === 背景（真实 bug，2024 年三服务 SQLite 零配置回退验证时发现）===
 * 三个服务几乎所有 entity 的自增主键都写成
 * `@PrimaryGeneratedColumn({ type: "bigint" })`（或 "int"/"tinyint" 等
 * 字符串别名）。TypeORM 0.2.x 的 `AbstractSqliteDriver.normalizeType()`
 * 只对 JS 原生 `Number` 类型做 "integer" 归一化，遇到字符串 "bigint" 会
 * 原样透传成列的 SQL 类型，生成 `"id" bigint PRIMARY KEY AUTOINCREMENT`。
 * 但 SQLite 的语法规则是 AUTOINCREMENT 只能加在字面类型正好是 INTEGER 的
 * 主键列上（大小写不敏感，但必须是这个词本身，"bigint"/"int"/"integer(20)"
 * 都不行），于是 synchronize 阶段建表直接报
 * `SqliteError: AUTOINCREMENT is only allowed on an INTEGER PRIMARY KEY`，
 * 三个服务在零配置回退到 SQLite 时全部无法启动。已用 better-sqlite3 +
 * TypeORM 复现确认（见 `database-resilience-abstraction` 任务记录）。
 *
 * === 为什么不直接改 entity 源码（方案A）===
 * `@PrimaryGeneratedColumn({ type: "bigint" })` 在 TypeORM 0.2.x 里还
 * 触发了另一段特殊逻辑（`ColumnMetadata.js` "bugfix for #720"）：只要
 * `generationStrategy === "increment"` 且 `type === "bigint"`，插入/查询
 * 返回的主键值会被强制转成字符串（规避超过 2^53 的精度丢失），这正是为什么
 * 现在几乎所有 entity 的主键属性都声明成 `id: string`。如果直接改 entity
 * 把 `type: "bigint"` 去掉，这个强制转字符串逻辑不再触发，主键运行时类型
 * 会从 string 变成 number——影响范围不只是 entity 文件本身，还波及所有
 * `id: string`/`xxxId: string` 类型标注、Controller/DTO 层对主键的字符串
 * 操作、以及 API 响应给前端的主键值类型（string → number），是一次
 * 全代码库层面的破坏性变更，且完全没必要为了"让 SQLite 能跑起来"去承担。
 *
 * === 这个函数做什么 ===
 * 直接改写 TypeORM 的 `MetadataArgsStorage`（全局单例，见下方"为什么能跨
 * pnpm 隔离的 typeorm 副本生效"）：找到所有 `generationStrategy` 为
 * "increment"/"rowid" 的主键列，如果它们的 `type` 是 SQLite 不认的数值
 * 类型别名字符串（"bigint"/"int"/"tinyint"/"smallint"/"mediumint"），把
 * `type` 改写为 JS 原生 `Number`。
 *
 * 只改 `type` 这一个字段，不触碰 `length`/`comment`/`default`/`name` 等
 * 其它 column options——mysql/postgresql 分支从未调用这个函数，行为完全
 * 不受影响；SQLite 分支下改写后 `AbstractSqliteDriver.normalizeType()`
 * 遇到 `column.type === Number` 会返回 "integer"（TypeORM 内置逻辑，不是
 * 这里新加的），从而生成合法的 `"id" integer PRIMARY KEY AUTOINCREMENT`。
 *
 * 主键运行时类型的连带影响：`type` 变成 `Number` 后，"bugfix for #720"
 * 的强制转字符串逻辑不再触发，SQLite 分支下主键返回值类型是 `number`
 * 而不是 `string`——这与 entity 源码里 `id: string` 的类型标注不完全
 * 一致，但 SQLite 分支目前只用于本地零配置回退/开发环境验证，不是生产
 * 路径，这个类型标注偏差可接受；mysql/postgresql 分支的返回值类型完全
 * 不受这个函数影响，因为它们从不调用它。
 *
 * === 为什么能跨 pnpm 隔离的 typeorm 副本生效 ===
 * pnpm 给 database-config/optimus-api/partner-service/marketing-service
 * 各自解析到了不同的 typeorm 物理拷贝（peer dependency 后缀不同，
 * 例如 `typeorm@0.2.45_mysql2@2.2.5` vs
 * `typeorm@0.2.45_better-sqlite3@..._mysql2@3.23.4..._pg@...`）。直接
 * `AbstractSqliteDriver.prototype` 打补丁的思路在这种环境下大概率不会
 * 生效于服务实际用到的那个 typeorm 实例。但 TypeORM 自己的
 * `getMetadataArgsStorage()`（`typeorm/globals.js`）刻意把
 * `MetadataArgsStorage` 存在 Node.js 的字面 `global` 对象上（源码注释：
 * "we should store metadata storage in a global variable otherwise it
 * brings too much problems"），目的就是让同一进程里不同 typeorm 物理拷贝
 * 之间共享同一份 entity 元数据。这里用同样的机制读写，已用真实的两份不同
 * typeorm 物理拷贝验证过：一份注册 entity 装饰器、另一份调用这个函数改写
 * metadata，改写结果对第一份可见。
 *
 * === 调用时机要求 ===
 * 必须在 entity 装饰器已经运行（即 entity 类已被 import，
 * `@PrimaryGeneratedColumn` 等装饰器已经把 column/generation metadata
 * 注册进 `MetadataArgsStorage`）、且 TypeORM `createConnection`/
 * `TypeOrmModule.forRootAsync` 真正建立连接执行 `synchronize` 之前调用。
 * 三个服务的 `app.module.ts` 里，entity 通过 `TypeOrmModule.forFeature()`
 * 静态 import 注册，NestJS 模块的静态 import 在 `useFactory` 执行前就已
 * 完成加载，因此在 `createDatabaseConfig()` 的 sqlite 分支里调用这个函数
 * 时，所有 entity 的 metadata 已经注册完毕，时机是安全的。
 */
export function fixupSqliteAutoIncrementPrimaryKeyTypes(): void {
    const INTEGER_TYPE_ALIASES = new Set(["bigint", "int", "tinyint", "smallint", "mediumint"]);
    const storage = getMetadataArgsStorage();

    for (const generation of storage.generations) {
        if (generation.strategy !== "increment" && generation.strategy !== "rowid") continue;

        const columnArgs = storage.columns.find(
            (column) => column.target === generation.target && column.propertyName === generation.propertyName,
        );
        if (!columnArgs) continue;

        const currentType = columnArgs.options.type;
        if (typeof currentType === "string" && INTEGER_TYPE_ALIASES.has(currentType)) {
            // ColumnOptions.type 在类型声明上是 readonly，但运行时是普通对象属性，
            // TypeORM 自己在多处（例如迁移生成器）也是直接对这个对象做属性赋值。
            (columnArgs.options as { type?: unknown }).type = Number;
        }
    }
}
