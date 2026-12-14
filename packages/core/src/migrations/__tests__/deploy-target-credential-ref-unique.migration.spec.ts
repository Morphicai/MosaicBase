import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, ConnectionOptions, createConnection } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { DeployControlPlane1793300000000 } from "../1793300000000-DeployControlPlane";
import { DeployTargetCredentialRefUnique1798400000000 } from "../1798400000000-DeployTargetCredentialRefUnique";

type Kind = "sqlite" | "postgres";
const kinds: Kind[] = ["sqlite"];
// 本机验证时显式开启;只使用调用方提供的测试库连接参数,不读取任何部署配置。
if (process.env.MOSAIC_TEST_TARGET_REF_POSTGRES === "true") kinds.push("postgres");

const TABLE = "op_deploy_target";
/** 每个用例专属的随机 schema 前缀:清理时只匹配本前缀 + 本次生成的精确名称。 */
const SCHEMA_PREFIX = "mosaic_target_ref_test_";

/**
 * 仅接受本文件自己生成的 schema 名,拒绝任何其他输入(含 public、空串、注入片段)。
 * 这使清理路径在结构上不可能指向调用方数据库中的其他 schema。
 */
function assertOwnedSchema(schema: string): void {
    if (!new RegExp(`^${SCHEMA_PREFIX}[0-9a-f]{32}$`).test(schema))
        throw new Error(`Refusing to touch schema "${schema}": not created by this test run`);
}

function postgresOptions(): ConnectionOptions {
    const previous = process.env.DATABASE_PROVIDER;
    process.env.DATABASE_PROVIDER = "postgresql";
    try {
        return { ...createDatabaseConfig({ entities: [], synchronize: false }),
            host: process.env.MOSAIC_TEST_POSTGRES_HOST || "127.0.0.1",
            port: Number(process.env.MOSAIC_TEST_POSTGRES_PORT || 55432),
            username: process.env.MOSAIC_TEST_POSTGRES_USER,
            password: process.env.MOSAIC_TEST_POSTGRES_PASSWORD,
            database: process.env.MOSAIC_TEST_POSTGRES_DATABASE || "mosaic_target_ref_test" } as ConnectionOptions;
    } finally {
        if (previous === undefined) delete process.env.DATABASE_PROVIDER;
        else process.env.DATABASE_PROVIDER = previous;
    }
}

describe.each(kinds)("deploy target credential_ref uniqueness on %s", kind => {
    jest.setTimeout(30000);
    let db: Connection | undefined;
    /** 只有 CREATE SCHEMA 真正成功后才记录,保证清理只会删除本用例确实创建的 schema。 */
    let schema: string | null = null;
    let adminOptions: ConnectionOptions | null = null;

    const add = (name: string, ref: string) => kind === "sqlite"
        ? db.query(`INSERT INTO ${TABLE} (name, driver_key, base_url, credential_ref) VALUES (?, ?, ?, ?)`, [name, "fake", `fake://${name}`, ref])
        : db.query(`INSERT INTO ${quote(schema!)}.${TABLE} (name, driver_key, base_url, credential_ref) VALUES ($1, $2, $3, $4)`, [name, "fake", `fake://${name}`, ref]);
    /** SQLite 报 "UNIQUE constraint failed", PostgreSQL 报 "violates unique constraint",MySQL 报 "Duplicate entry"。 */
    const uniqueViolation = /unique|duplicate key|duplicate entry/i;

    beforeEach(async () => {
        if (kind === "sqlite") {
            db = await createConnection({ type: "better-sqlite3", database: ":memory:", name: randomUUID(), entities: [], synchronize: false } as ConnectionOptions);
        } else {
            const base = postgresOptions();
            adminOptions = base;
            // 第一条连接只用于建立隔离 schema,不绑定 search_path,以便显式校验 public 的状态。
            const admin = await createConnection({ ...base, name: randomUUID(), entities: [], synchronize: false } as ConnectionOptions);
            try {
                // 误配保护:若调用方把测试指向了已有 op_deploy_target 的库,拒绝继续,绝不清理预存在的数据。
                const existing = await admin.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`public.${TABLE}`]);
                if (existing[0]?.present === true || existing[0]?.present === "t" || existing[0]?.present === 1)
                    throw new Error(`Refusing to run: ${base.database} already has public.${TABLE}. Point the test at a disposable database.`);

                const created = `${SCHEMA_PREFIX}${randomUUID().replace(/-/g, "")}`;
                assertOwnedSchema(created);
                // 不带 IF NOT EXISTS:若随机名意外撞上已有 schema,失败退出而不是复用它。
                await admin.query(`CREATE SCHEMA ${quote(created)}`);
                schema = created;
            } finally {
                await admin.close();
            }

            // 迁移与原始 SQL 都限定到隔离 schema:
            //  - `schema` 让 TypeORM 的 buildTableName / createTable / createIndex 显式带上 schema;
            //  - `search_path` 让未带 schema 的 hasTable/getTable 与裸 SQL 都解析到同一 schema,绝不落到 public。
            db = await createConnection({ ...base, name: randomUUID(), entities: [], synchronize: false,
                schema, extra: { options: `-c search_path=${schema}` } } as ConnectionOptions);
        }
        await new DeployControlPlane1793300000000().up(db.createQueryRunner());
    });

    afterEach(async () => {
        try {
            // 只清理本用例自己创建的随机 schema;校验失败则宁可泄漏也不删调用方的任何 schema。
            if (schema && adminOptions) {
                const owned = schema;
                const admin = await createConnection({ ...adminOptions, name: randomUUID(), entities: [], synchronize: false } as ConnectionOptions);
                try {
                    assertOwnedSchema(owned);
                    await admin.query(`DROP SCHEMA IF EXISTS ${quote(owned)} CASCADE`);
                } finally {
                    await admin.close();
                }
            }
        } finally {
            schema = null;
            adminOptions = null;
            await db?.close();
        }
    });

    it("runs entirely inside the per-test schema and never touches public", async () => {
        if (kind !== "postgres") return;
        expect(await db.query("SELECT current_schema() AS name")).toEqual([{ name: schema }]);
        // search_path 只含隔离 schema:未显式带 schema 的 SQL(含迁移内的原始查询)不可能回落到 public。
        // 在 SQL 侧做布尔比较:pg 驱动把 name[] 返回为字符串字面量(如 "{schema}"),跨驱动版本不稳定。
        expect(await db.query("SELECT current_schemas(false) = ARRAY[$1]::name[] AS isolated", [schema])).toEqual([{ isolated: true }]);
        const tables = await db.query("SELECT table_schema FROM information_schema.tables WHERE table_name = $1", [TABLE]);
        expect(tables).toEqual([{ table_schema: schema }]);
        // TypeORM query runner 的 schema 解析与迁移使用的路径一致。
        expect((await db.createQueryRunner().getTable(TABLE))!.schema).toBe(schema);
        // public 始终为空:迁移、原始 SQL 与清理都没有向 public 写入。
        // IS NOT NULL 是布尔表达式:表不存在时 to_regclass 返回 NULL,表达式结果为 false(而非 NULL)。
        expect(await db.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`public.${TABLE}`])).toEqual([{ present: false }]);
    });

    it("adds the unique index, rejects a duplicate reference and rolls back cleanly", async () => {
        const migration = new DeployTargetCredentialRefUnique1798400000000();
        const runner = db.createQueryRunner();
        try {
            await add("first", "deploy-targets/TOKEN_A");
            await migration.up(runner);
            await add("second", "deploy-targets/TOKEN_B");
            await expect(add("duplicate", "deploy-targets/TOKEN_A")).rejects.toThrow(uniqueViolation);
            expect(await db.query(`SELECT name FROM ${kind === "sqlite" ? TABLE : `${quote(schema!)}.${TABLE}`} ORDER BY name`))
                .toEqual([{ name: "first" }, { name: "second" }]);
            // 幂等:重复 up 不报错
            await migration.up(runner);
            await migration.down(runner);
            // 回滚后约束解除,数据保留
            await add("after-rollback", "deploy-targets/TOKEN_A");
            expect(Number((await db.query(`SELECT COUNT(*) AS total FROM ${kind === "sqlite" ? TABLE : `${quote(schema!)}.${TABLE}`}`))[0].total)).toBe(3);
            // 回滚期间产生的重复数据不会被静默接受:再次 up 明确拒绝,等待人工处理。
            await expect(migration.up(runner)).rejects.toThrow(/duplicated credential_ref/);
        } finally {
            await runner.release();
        }
    });

    it("refuses to guess when legacy rows already collide, never echoes the reference, and leaves rows untouched", async () => {
        const migration = new DeployTargetCredentialRefUnique1798400000000();
        const runner = db.createQueryRunner();
        try {
            await add("renamed-legacy", "deploy-targets/TOKEN_SAME");
            await add("recreated", "deploy-targets/TOKEN_SAME");
            // 报错只给出重复组的数量;引用值本身不得进入错误消息(可能被日志采集)。
            await expect(migration.up(runner)).rejects.toThrow(/1 duplicated credential_ref value/);
            await expect(migration.up(runner)).rejects.not.toThrow(/TOKEN_SAME|deploy-targets\//);
            const rows = await db.query(`SELECT name, credential_ref FROM ${kind === "sqlite" ? TABLE : `${quote(schema!)}.${TABLE}`} ORDER BY name`);
            expect(rows).toEqual([
                { name: "recreated", credential_ref: "deploy-targets/TOKEN_SAME" },
                { name: "renamed-legacy", credential_ref: "deploy-targets/TOKEN_SAME" },
            ]);
            expect((await runner.getTable(TABLE))!.indices.some(item => item.isUnique && item.columnNames.includes("credential_ref"))).toBe(false);
        } finally {
            await runner.release();
        }
    });

    it("refuses to skip on an index with the expected name but the wrong shape", async () => {
        const migration = new DeployTargetCredentialRefUnique1798400000000();
        const runner = db.createQueryRunner();
        const target = kind === "sqlite" ? TABLE : `${quote(schema!)}.${TABLE}`;
        const expectedIndex = new (require("typeorm").DefaultNamingStrategy)().indexName(TABLE, ["credential_ref"]);
        try {
            await add("first", "deploy-targets/TOKEN_A");
            // 同名但不是 UNIQUE:仅凭名字跳过会让 uniqueness 静默缺失。
            await db.query(`CREATE INDEX ${quote(expectedIndex)} ON ${target} (credential_ref)`);
            await expect(migration.up(runner)).rejects.toThrow(/not a full-table single-column UNIQUE index on credential_ref/);
            await db.query(`DROP INDEX ${kind === "sqlite" ? quote(expectedIndex) : `${quote(schema!)}.${quote(expectedIndex)}`}`);

            // 同名、UNIQUE,但列不同。
            await db.query(`CREATE UNIQUE INDEX ${quote(expectedIndex)} ON ${target} (name)`);
            await expect(migration.up(runner)).rejects.toThrow(/not a full-table single-column UNIQUE index on credential_ref/);
            await db.query(`DROP INDEX ${kind === "sqlite" ? quote(expectedIndex) : `${quote(schema!)}.${quote(expectedIndex)}`}`);

            // 同名、UNIQUE,但是复合列。
            await db.query(`CREATE UNIQUE INDEX ${quote(expectedIndex)} ON ${target} (credential_ref, name)`);
            await expect(migration.up(runner)).rejects.toThrow(/not a full-table single-column UNIQUE index on credential_ref/);
            await db.query(`DROP INDEX ${kind === "sqlite" ? quote(expectedIndex) : `${quote(schema!)}.${quote(expectedIndex)}`}`);

            // 同名、UNIQUE、单列 credential_ref,但带 WHERE 谓词(部分唯一索引):只约束满足谓词的行,
            // NULL 或不满足谓词的重复引用仍可插入,无法保证全表唯一 —— 必须拒绝。PG 与 SQLite 都支持。
            await db.query(`CREATE UNIQUE INDEX ${quote(expectedIndex)} ON ${target} (credential_ref) WHERE credential_ref IS NOT NULL`);
            await expect(migration.up(runner)).rejects.toThrow(/not a full-table single-column UNIQUE index/);
            await db.query(`DROP INDEX ${kind === "sqlite" ? quote(expectedIndex) : `${quote(schema!)}.${quote(expectedIndex)}`}`);

            if (kind === "postgres") {
                // 防御纵深:若 TypeORM 解析 pg_get_expr 失败而丢失 WHERE(existing.where 为空),上面的元数据检查会被绕过。
                // PG catalog 的 indpred 必须独立拒绝部分索引。这里把 getTable 返回的 where 抹掉,只验证 catalog 这一层。
                await db.query(`CREATE UNIQUE INDEX ${quote(expectedIndex)} ON ${target} (credential_ref) WHERE credential_ref IS NOT NULL`);
                const getTable = runner.getTable.bind(runner);
                const lostWhere = jest.spyOn(runner, "getTable").mockImplementation(async (name: string) => {
                    const table = await getTable(name);
                    if (table) for (const item of table.indices) item.where = undefined;
                    return table;
                });
                try {
                    await expect(migration.up(runner)).rejects.toThrow(/partial index in PostgreSQL \(indpred is set\)/);
                } finally {
                    lostWhere.mockRestore();
                }
                // 失败不得删除索引:操作者需要看到并自行处理冲突定义。
                const partialStillThere = await db.query(`SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname = $2`, [schema, expectedIndex]);
                expect(partialStillThere).toHaveLength(1);
                await db.query(`DROP INDEX ${quote(schema!)}.${quote(expectedIndex)}`);
            }

            // 同名、UNIQUE,但第二列是表达式 lower(name)。PostgreSQL 的 TypeORM 元数据用 attnum = ANY(indkey) 做
            // INNER JOIN,表达式列(attnum 0)被静默丢弃,columnNames 只剩 credential_ref —— 单看元数据会误判为
            // 单列唯一。必须用 pg_catalog(indnkeyatts / indexprs)识别。SQLite 同样支持表达式索引。
            await db.query(`CREATE UNIQUE INDEX ${quote(expectedIndex)} ON ${target} (credential_ref, lower(name))`);
            await expect(migration.up(runner)).rejects.toThrow(/single-column UNIQUE index on credential_ref/);
            // 失败不得删除索引:操作者需要看到并自行处理冲突定义。
            const stillThere = kind === "sqlite"
                ? await db.query(`SELECT name FROM sqlite_master WHERE type = \x27index\x27 AND name = \x27${expectedIndex}\x27`)
                : await db.query(`SELECT indexname FROM pg_indexes WHERE schemaname = $1 AND indexname = $2`, [schema, expectedIndex]);
            expect(stillThere).toHaveLength(1);
            await db.query(`DROP INDEX ${kind === "sqlite" ? quote(expectedIndex) : `${quote(schema!)}.${quote(expectedIndex)}`}`);

            // 形态正确的同名索引才允许幂等跳过,且不改动数据。
            await db.query(`CREATE UNIQUE INDEX ${quote(expectedIndex)} ON ${target} (credential_ref)`);
            await expect(migration.up(runner)).resolves.toBeUndefined();
            expect(Number((await db.query(`SELECT COUNT(*) AS total FROM ${target}`))[0].total)).toBe(1);
        } finally {
            await runner.release();
        }
    });
});

/** 只接受已通过 assertOwnedSchema 的标识符;仍用双引号包裹,避免依赖大小写折叠。 */
function quote(identifier: string): string {
    if (!/^[a-z0-9_]+$/i.test(identifier)) throw new Error(`Unsafe SQL identifier: ${identifier}`);
    return `"${identifier}"`;
}
