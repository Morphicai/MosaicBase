import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { createDatabaseConfig } from "../database-config.factory";

// mysql2 驱动专属字段，postgresql/sqlite 分支的返回值里不应该出现任何一个。
const MYSQL2_SPECIFIC_KEYS = [
    "keepConnectionAlive",
    "extra",
    "retryAttempts",
    "retryDelay",
    "connectTimeout",
    "timeout",
];

// DATABASE_PROVIDER/DATABASE_HOST 会污染其它测试，每个测试前后都要清理，
// 避免测试间互相影响。
beforeEach(() => {
    delete process.env.DATABASE_PROVIDER;
    delete process.env.DATABASE_HOST;
});

afterEach(() => {
    delete process.env.DATABASE_PROVIDER;
    delete process.env.DATABASE_HOST;
});

test("Feature: database-resilience-abstraction: 未设置 DATABASE_PROVIDER 但设置了 DATABASE_HOST 时走 mysql 分支（现状行为不变）", () => {
    process.env.DATABASE_HOST = "some-mysql-host";
    const result = createDatabaseConfig({ entities: [] });
    assert.equal(result.type, "mysql");
});

test("Feature: database-resilience-abstraction: DATABASE_PROVIDER=mysql 显式走 mysql 分支", () => {
    process.env.DATABASE_PROVIDER = "mysql";
    const result = createDatabaseConfig({ entities: [] });
    assert.equal(result.type, "mysql");
});

test("Feature: database-resilience-abstraction: DATABASE_PROVIDER=postgresql 走 postgres 分支且不含 mysql2 专属字段", () => {
    process.env.DATABASE_PROVIDER = "postgresql";
    const result = createDatabaseConfig({ entities: [] }) as Record<string, unknown>;
    assert.equal(result.type, "postgres");
    for (const key of MYSQL2_SPECIFIC_KEYS) {
        assert.ok(!(key in result), `postgresql 分支返回值不应包含 mysql2 专属字段 "${key}"`);
    }
});

test("Feature: database-resilience-abstraction: DATABASE_PROVIDER=sqlite 走 better-sqlite3 分支且不含 mysql2 专属字段", () => {
    process.env.DATABASE_PROVIDER = "sqlite";
    const result = createDatabaseConfig({ entities: [] }) as Record<string, unknown>;
    // TypeORM 0.2.x DatabaseType 里 better-sqlite3 驱动对应的 type 值是
    // "better-sqlite3"，不是 "sqlite"（"sqlite" 对应内置 sqlite3 驱动）。
    assert.equal(result.type, "better-sqlite3");
    for (const key of MYSQL2_SPECIFIC_KEYS) {
        assert.ok(!(key in result), `sqlite 分支返回值不应包含 mysql2 专属字段 "${key}"`);
    }
});

test("Feature: database-resilience-abstraction: 非法 DATABASE_PROVIDER 值恒定回退到 mysql（即使 DATABASE_HOST 也未设置）", () => {
    fc.assert(
        fc.property(
            fc
                .string({ minLength: 1, maxLength: 20 })
                .filter((s) => s !== "mysql" && s !== "postgresql" && s !== "sqlite"),
            (invalidProvider) => {
                process.env.DATABASE_PROVIDER = invalidProvider;
                const result = createDatabaseConfig({ entities: [] });
                assert.equal(result.type, "mysql");
            },
        ),
        { numRuns: 100 },
    );
});

test("Feature: database-resilience-abstraction: 非法 DATABASE_PROVIDER 具体样例回退到 mysql", () => {
    for (const invalidValue of ["some-invalid-value", "MYSQL", "postgres", "SQLITE", "oracle"]) {
        process.env.DATABASE_PROVIDER = invalidValue;
        const result = createDatabaseConfig({ entities: [] });
        assert.equal(result.type, "mysql", `DATABASE_PROVIDER="${invalidValue}" 应回退到 mysql`);
    }
});

test("Feature: database-resilience-abstraction: entities 在 mysql/postgresql/sqlite 三个分支下都原样透传", () => {
    const entities = ["/fake/path/**/*.entity.js"];

    process.env.DATABASE_HOST = "some-mysql-host";
    assert.deepEqual(createDatabaseConfig({ entities }).entities, entities);
    delete process.env.DATABASE_HOST;

    process.env.DATABASE_PROVIDER = "postgresql";
    assert.deepEqual(createDatabaseConfig({ entities }).entities, entities);

    process.env.DATABASE_PROVIDER = "sqlite";
    assert.deepEqual(createDatabaseConfig({ entities }).entities, entities);
});

test("Feature: database-resilience-abstraction: logger 传入时原样透传", () => {
    process.env.DATABASE_HOST = "some-mysql-host";
    const fakeLogger = { log: () => undefined } as unknown as NonNullable<
        Parameters<typeof createDatabaseConfig>[0]["logger"]
    >;
    const result = createDatabaseConfig({ entities: [], logger: fakeLogger });
    assert.equal(result.logger, fakeLogger);
});

test("Feature: database-resilience-abstraction: 不传 logger 时返回值上不出现 logger 这个 key", () => {
    process.env.DATABASE_HOST = "some-mysql-host";
    const result = createDatabaseConfig({ entities: [] });
    assert.ok(!("logger" in result));
});

test("Feature: database-resilience-abstraction: mysql 分支下 synchronize 显式传入值被原样透传", () => {
    process.env.DATABASE_HOST = "some-mysql-host";
    assert.equal(createDatabaseConfig({ entities: [], synchronize: true }).synchronize, true);
    assert.equal(createDatabaseConfig({ entities: [], synchronize: false }).synchronize, false);
});

test("Feature: database-resilience-abstraction: postgresql 分支下 synchronize 显式传入值被原样透传", () => {
    process.env.DATABASE_PROVIDER = "postgresql";
    assert.equal(createDatabaseConfig({ entities: [], synchronize: true }).synchronize, true);
    assert.equal(createDatabaseConfig({ entities: [], synchronize: false }).synchronize, false);
});

test("Feature: database-resilience-abstraction: mysql 分支下未传 synchronize 时默认值为 false", () => {
    process.env.DATABASE_HOST = "some-mysql-host";
    const result = createDatabaseConfig({ entities: [] });
    assert.equal(result.synchronize, false);
});

test("Feature: database-resilience-abstraction: postgresql 分支下未传 synchronize 时默认值为 false", () => {
    process.env.DATABASE_PROVIDER = "postgresql";
    const result = createDatabaseConfig({ entities: [] });
    assert.equal(result.synchronize, false);
});

test("Feature: database-resilience-abstraction: sqlite 分支即使显式传入 synchronize:false 结果仍强制为 true", () => {
    process.env.DATABASE_PROVIDER = "sqlite";
    const result = createDatabaseConfig({ entities: [], synchronize: false });
    assert.equal(result.synchronize, true);
});

// ── 零配置回退（新增行为） ──────────────────────────────────────

test("Feature: database-resilience-abstraction: 零配置回退——DATABASE_PROVIDER 和 DATABASE_HOST 都未设置时回退到 better-sqlite3", () => {
    // beforeEach 已确保两者都未设置
    const result = createDatabaseConfig({ entities: [] }) as Record<string, unknown>;
    assert.equal(result.type, "better-sqlite3");
});

test("Feature: database-resilience-abstraction: 零配置回退不受 DATABASE_HOST 存在与否以外因素影响——设置了 DATABASE_HOST 就不回退", () => {
    process.env.DATABASE_HOST = "localhost";
    const result = createDatabaseConfig({ entities: [] });
    assert.equal(result.type, "mysql");
});

test("Feature: database-resilience-abstraction: 零配置回退时 fallbackSqlitePath 生效为数据库文件路径", () => {
    const result = createDatabaseConfig({ entities: [], fallbackSqlitePath: "./data/my-service.sqlite" });
    assert.equal(result.database, "./data/my-service.sqlite");
});

test("Feature: database-resilience-abstraction: 零配置回退时未传 fallbackSqlitePath 使用通用默认路径", () => {
    const result = createDatabaseConfig({ entities: [] });
    assert.equal(result.database, "./data/database.sqlite");
});

test("Feature: database-resilience-abstraction: 零配置回退时 SQLITE_DATABASE_PATH 环境变量优先级高于 fallbackSqlitePath", () => {
    process.env.SQLITE_DATABASE_PATH = "./data/env-override.sqlite";
    try {
        const result = createDatabaseConfig({ entities: [], fallbackSqlitePath: "./data/my-service.sqlite" });
        assert.equal(result.database, "./data/env-override.sqlite");
    } finally {
        delete process.env.SQLITE_DATABASE_PATH;
    }
});

test("Feature: database-resilience-abstraction: 显式 DATABASE_PROVIDER=sqlite 场景下 fallbackSqlitePath 同样生效（不区分显式选择还是零配置回退）", () => {
    process.env.DATABASE_PROVIDER = "sqlite";
    const result = createDatabaseConfig({ entities: [], fallbackSqlitePath: "./data/my-service.sqlite" });
    assert.equal(result.database, "./data/my-service.sqlite");
});

// ── migrations 字段透传（database-migration-mechanism 新增） ──────────

test("Feature: database-migration-mechanism: mysql 分支下 migrations 字段原样透传", () => {
    process.env.DATABASE_HOST = "some-mysql-host";
    const migrations = ["/fake/path/migrations/*.js"];
    const result = createDatabaseConfig({ entities: [], migrations }) as Record<string, unknown>;
    assert.deepEqual(result.migrations, migrations);
});

test("Feature: database-migration-mechanism: postgresql 分支下 migrations 字段原样透传", () => {
    process.env.DATABASE_PROVIDER = "postgresql";
    const migrations = ["/fake/path/migrations/*.js"];
    const result = createDatabaseConfig({ entities: [], migrations }) as Record<string, unknown>;
    assert.deepEqual(result.migrations, migrations);
});

test("Feature: database-migration-mechanism: sqlite 分支下 migrations 字段同样原样透传（即使 synchronize 固定为 true，接口仍保持一致）", () => {
    process.env.DATABASE_PROVIDER = "sqlite";
    const migrations = ["/fake/path/migrations/*.js"];
    const result = createDatabaseConfig({ entities: [], migrations }) as Record<string, unknown>;
    assert.deepEqual(result.migrations, migrations);
    assert.equal(result.synchronize, true); // Decision 5：sqlite 分支不受本次变更影响
});

test("Feature: database-migration-mechanism: 不传 migrations 时返回值上不出现 migrations 这个 key（三个分支都不应该）", () => {
    process.env.DATABASE_HOST = "some-mysql-host";
    assert.ok(!("migrations" in createDatabaseConfig({ entities: [] })));

    process.env.DATABASE_PROVIDER = "postgresql";
    assert.ok(!("migrations" in createDatabaseConfig({ entities: [] })));

    process.env.DATABASE_PROVIDER = "sqlite";
    assert.ok(!("migrations" in createDatabaseConfig({ entities: [] })));
});

test("Feature: database-migration-mechanism: 零配置回退——连接失败不应该触发回退，回退只看配置是否存在", () => {
    // 这条测试断言的是设计原则本身：resolveDatabaseProvider 不接受、也不
    // 可能接受任何"连接是否成功"的信号作为输入——它的签名只有两个字符串
    // 参数（环境变量原始值），不存在连接探测逻辑。这里通过设置一个格式
    // 上"看起来配置了但实际连不上"的 DATABASE_HOST 值，验证依然停留在
    // mysql 分支（不会因为这个地址将来连不上就被这个函数提前切换掉）。
    process.env.DATABASE_HOST = "unreachable-host-that-does-not-exist.invalid";
    const result = createDatabaseConfig({ entities: [] });
    assert.equal(result.type, "mysql");
});
