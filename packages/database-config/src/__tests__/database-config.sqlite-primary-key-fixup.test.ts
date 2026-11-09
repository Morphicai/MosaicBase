import "reflect-metadata";
import { test } from "node:test";
import assert from "node:assert/strict";
import { Entity, PrimaryGeneratedColumn, Column, createConnection, getMetadataArgsStorage } from "typeorm";
import { createDatabaseConfig } from "../database-config.factory";

/**
 * Feature: database-resilience-abstraction（SQLite AUTOINCREMENT 兼容性
 * 修复）
 *
 * 复现真实 bug：三个服务几乎所有 entity 的自增主键都写成
 * `@PrimaryGeneratedColumn({ type: "bigint" })`，这类 entity 在零配置
 * 回退到 SQLite 时，synchronize 建表阶段会因为 SQLite 的
 * "AUTOINCREMENT is only allowed on an INTEGER PRIMARY KEY" 规则而失败
 * （详见 database-config.sqlite-primary-key-fixup.ts 头注释）。这里用真实
 * TypeORM 装饰器 + better-sqlite3 内存库复现，并验证 `createDatabaseConfig`
 * 的 sqlite 分支修复后可以正常建表、插入、读取。
 *
 * `DATABASE_PROVIDER`/`SQLITE_DATABASE_PATH` 是进程级环境变量，每个测试
 * 前后清理，避免污染同一个 worker 里的其它测试文件。
 *
 * === 关于测试用例执行顺序的强约束 ===
 * `fixupSqliteAutoIncrementPrimaryKeyTypes()` 修复的是 TypeORM 全局共享
 * 的 `MetadataArgsStorage`（这是设计上刻意的、跨连接持久的修改，见
 * database-config.sqlite-primary-key-fixup.ts 头注释"为什么能跨 pnpm
 * 隔离的 typeorm 副本生效"），而且它扫描的是**当时已注册的全部**
 * increment/rowid 主键列，不按 `options.entities` 过滤——这不是本文件
 * 测试的局限，而是真实生产场景的必然设计：optimus-api/marketing-service/
 * marketing-service 传给 `entities` 的都是 glob 字符串（例如
 * `${__dirname}/**\/*.entity{.ts,.js}`），不是已解析的 entity 类数组，
 * `createDatabaseConfig()` 执行时根本拿不到具体的 entity 类列表可供过滤，
 * 只能在"当前已通过装饰器注册的全部主键列"这个全局范围内工作。
 *
 * 因此本文件里"验证 mysql/postgresql 分支不触发修复"的用例必须排在
 * "验证 sqlite 分支确实触发修复"的用例**之前**——同一个文件里所有类装饰器
 * 在模块加载时就已经全部执行完（所有 entity 的 column/generation
 * metadata 在任何 test() 回调运行前就已注册），一旦某条用例调用了 sqlite
 * 分支触发修复，它会修改这个进程里**所有**已注册的 bigint 自增主键列，
 * 包括本文件后面才声明、但装饰器早已跑过的其它测试 entity——不只是
 * 调用方那次传入的 entity。node:test 默认按声明顺序顺序执行同文件内的
 * 用例，这里依赖这个顺序保证。
 */

@Entity({ name: "bigint_pk_mysql_untouched" })
class BigintPrimaryKeyEntityForMysqlBranch {
    @PrimaryGeneratedColumn({ type: "bigint" })
    id!: string;

    @Column({ type: "varchar" })
    name!: string;
}

test("Feature: database-resilience-abstraction: mysql 分支不会触发 sqlite 专属的主键类型修复——metadata 里的 bigint 类型原样保留", () => {
    delete process.env.DATABASE_PROVIDER;
    delete process.env.DATABASE_HOST;
    process.env.DATABASE_HOST = "some-mysql-host"; // 触发 mysql 分支，不会真正连接

    try {
        const config = createDatabaseConfig({ entities: [BigintPrimaryKeyEntityForMysqlBranch] });
        assert.equal(config.type, "mysql");

        const storage = getMetadataArgsStorage();
        const columnArgs = storage.columns.find(
            (c) => c.target === BigintPrimaryKeyEntityForMysqlBranch && c.propertyName === "id",
        );
        assert.ok(columnArgs, "expected column metadata to exist");
        assert.equal(
            columnArgs?.options.type,
            "bigint",
            "mysql 分支下不应该调用 sqlite 专属的 fixup，bigint 类型必须原样保留",
        );
    } finally {
        delete process.env.DATABASE_HOST;
    }
});

@Entity({ name: "bigint_pk_postgres_untouched" })
class BigintPrimaryKeyEntityForPostgresBranch {
    @PrimaryGeneratedColumn({ type: "bigint" })
    id!: string;

    @Column({ type: "varchar" })
    name!: string;
}

test("Feature: database-resilience-abstraction: postgresql 分支不会触发 sqlite 专属的主键类型修复——metadata 里的 bigint 类型原样保留", () => {
    delete process.env.DATABASE_PROVIDER;
    delete process.env.DATABASE_HOST;
    process.env.DATABASE_PROVIDER = "postgresql";

    try {
        const config = createDatabaseConfig({ entities: [BigintPrimaryKeyEntityForPostgresBranch] });
        assert.equal(config.type, "postgres");

        const storage = getMetadataArgsStorage();
        const columnArgs = storage.columns.find(
            (c) => c.target === BigintPrimaryKeyEntityForPostgresBranch && c.propertyName === "id",
        );
        assert.ok(columnArgs, "expected column metadata to exist");
        assert.equal(
            columnArgs?.options.type,
            "bigint",
            "postgresql 分支下不应该调用 sqlite 专属的 fixup，bigint 类型必须原样保留",
        );
    } finally {
        delete process.env.DATABASE_PROVIDER;
    }
});

@Entity({ name: "bigint_pk_repro" })
class BigintPrimaryKeyEntityForRepro {
    @PrimaryGeneratedColumn({ type: "bigint" })
    id!: string;

    @Column({ type: "varchar" })
    name!: string;
}

test("Feature: database-resilience-abstraction: bigint 自增主键 entity 在未修复前会导致 SQLite 建表失败（复现 bug）", async () => {
    // 直接用 better-sqlite3 驱动连接，不经过 createDatabaseConfig 的
    // sqlite 分支（也就不会调用 fixupSqliteAutoIncrementPrimaryKeyTypes），
    // 复现修复前的真实报错。
    await assert.rejects(
        async () => {
            const connection = await createConnection({
                name: "bug-repro",
                type: "better-sqlite3",
                database: ":memory:",
                entities: [BigintPrimaryKeyEntityForRepro],
                synchronize: true,
            } as never);
            await connection.close();
        },
        (error: Error) => {
            assert.match(error.message, /AUTOINCREMENT is only allowed on an INTEGER PRIMARY KEY/);
            return true;
        },
    );
});

@Entity({ name: "bigint_pk_fixup_verify" })
class BigintPrimaryKeyEntityForFixupVerify {
    @PrimaryGeneratedColumn({ type: "bigint" })
    id!: string;

    @Column({ type: "varchar" })
    name!: string;
}

test("Feature: database-resilience-abstraction: createDatabaseConfig 的 sqlite 分支修复后，bigint 自增主键 entity 可以正常建表、插入、读取", async () => {
    process.env.DATABASE_PROVIDER = "sqlite";
    process.env.SQLITE_DATABASE_PATH = ":memory:";

    try {
        const config = createDatabaseConfig({ entities: [BigintPrimaryKeyEntityForFixupVerify] });
        const connection = await createConnection({ ...config, name: "fixup-verify" } as never);

        try {
            const repo = connection.getRepository(BigintPrimaryKeyEntityForFixupVerify);
            const saved = await repo.save(repo.create({ name: "hello" }));
            assert.ok(saved.id !== undefined && saved.id !== null);

            const found = await repo.findOne(saved.id);
            assert.equal(found?.name, "hello");
        } finally {
            await connection.close();
        }
    } finally {
        delete process.env.DATABASE_PROVIDER;
        delete process.env.SQLITE_DATABASE_PATH;
    }
});
