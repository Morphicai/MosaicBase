import "reflect-metadata";
import { randomBytes, randomUUID } from "node:crypto";
import { Connection, ConnectionOptions, EntityManager, createConnection } from "typeorm";
import type { ObjectLiteral, Repository } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";

/**
 * PostgreSQL 真实事务并发回归(两个阻断问题的实库验证):
 *  1. 同名并发 insert 的 23505 之后,错误分类不得在已中止事务内再发语句(否则 25P02 → 500);
 *  2. 首次创建不同 Target 时并发建 `deploy-targets` 分组的 23505,失败方必须受控恢复而不是 500。
 *
 * 仅在显式开启时运行,且只使用调用方提供的一次性测试库;每个用例独占随机 schema,拒绝预存在数据。
 */
const SCHEMA_PREFIX = "mosaic_target_concurrency_test_";
const TABLE = "op_deploy_target";
process.env.AUTH_SECRET_ENCRYPTION_KEY ||= randomBytes(32).toString("base64");
const enabled = process.env.MOSAIC_TEST_TARGET_CONCURRENCY_POSTGRES === "true";
const describePostgres = enabled ? describe : describe.skip;
if (enabled) process.env.DATABASE_PROVIDER = "postgresql";

// 实体的主键类型在模块加载时按 provider 固化;开启 PG 时必须在加载实体前设置,故用 require 而非顶层 import。
const { DeployTargetService } = require("../deploy-target.service") as typeof import("../deploy-target.service");
const { DeployTargetEntity } = require("../../entities/deploy-target.entity") as typeof import("../../entities/deploy-target.entity");
const { DeploymentEntity } = require("../../entities/deployment.entity") as typeof import("../../entities/deployment.entity");
const { DeployDriverRegistry } = require("../../contract/driver-registry") as typeof import("../../contract/driver-registry");
const { ONBOARDING_ENTITIES } = require("../../onboarding/onboarding.entity") as typeof import("../../onboarding/onboarding.entity");
const { SecretsService, SECRET_GROUP_NAME_INDEX } = require("../../../secrets/secrets.service") as typeof import("../../../secrets/secrets.service");
const { SecretGroupEntity } = require("../../../secrets/entities/secret-group.entity") as typeof import("../../../secrets/entities/secret-group.entity");
const { SecretEntity } = require("../../../secrets/entities/secret.entity") as typeof import("../../../secrets/entities/secret.entity");
const { SecretValueEntity } = require("../../../secrets/entities/secret-value.entity") as typeof import("../../../secrets/entities/secret-value.entity");
const { SecretEnvironmentEntity } = require("../../../secrets/entities/secret-environment.entity") as typeof import("../../../secrets/entities/secret-environment.entity");
const { SecretBindingEntity } = require("../../../secrets/entities/secret-binding.entity") as typeof import("../../../secrets/entities/secret-binding.entity");

function assertOwnedSchema(schema: string): void {
    if (!new RegExp(`^${SCHEMA_PREFIX}[0-9a-f]{32}$`).test(schema))
        throw new Error(`Refusing to touch schema "${schema}": not created by this test run`);
}
function quote(identifier: string): string {
    if (!/^[a-z0-9_]+$/i.test(identifier)) throw new Error(`Unsafe SQL identifier: ${identifier}`);
    return `"${identifier}"`;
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
            database: process.env.MOSAIC_TEST_POSTGRES_DATABASE || "mosaic_target_concurrency_test" } as ConnectionOptions;
    } finally {
        if (previous === undefined) delete process.env.DATABASE_PROVIDER;
        else process.env.DATABASE_PROVIDER = previous;
    }
}

const ENTITIES = [DeployTargetEntity, DeploymentEntity, ...ONBOARDING_ENTITIES,
    SecretGroupEntity, SecretEntity, SecretValueEntity, SecretEnvironmentEntity, SecretBindingEntity];
const logService = { createLog: async () => null } as never;
const perms = { findUserPermissionCodes: async () => [] } as never;
const actor = { id: "1" };

/** 每个连接一套独立服务实例,模拟两个并发请求各自的进程内单例。 */
function buildService(db: Connection) {
    const secrets = new SecretsService(
        db.getRepository(SecretGroupEntity), db.getRepository(SecretEntity), db.getRepository(SecretValueEntity),
        db.getRepository(SecretEnvironmentEntity), db.getRepository(SecretBindingEntity), logService, perms);
    const targets = new DeployTargetService(
        db.getRepository(DeployTargetEntity) as never, db.getRepository(DeploymentEntity) as never,
        new DeployDriverRegistry(), secrets, logService);
    return { secrets, targets };
}

describePostgres("DeployTargetService PostgreSQL transaction concurrency", () => {
    jest.setTimeout(60000);
    let admin: Connection | undefined;
    let schema: string | null = null;
    let adminOptions: ConnectionOptions | undefined;
    const connections: Connection[] = [];

    async function open(synchronize: boolean) {
        const db = await createConnection({ ...adminOptions!, name: randomUUID(), entities: ENTITIES, synchronize,
            schema: schema!, extra: { options: `-c search_path=${schema}` } } as ConnectionOptions);
        connections.push(db);
        return db;
    }

    beforeEach(async () => {
        adminOptions = postgresOptions();
        const connection = await createConnection({ ...adminOptions, name: randomUUID(), entities: [], synchronize: false } as ConnectionOptions);
        admin = connection;
        const existing = await connection.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`public.${TABLE}`]);
        if (existing[0]?.present === true || existing[0]?.present === "t" || existing[0]?.present === 1)
            throw new Error(`Refusing to run: ${adminOptions.database} already has public.${TABLE}. Point the test at a disposable database.`);
        const created = `${SCHEMA_PREFIX}${randomUUID().replace(/-/g, "")}`;
        assertOwnedSchema(created);
        await connection.query(`CREATE SCHEMA ${quote(created)}`);
        schema = created;
    });

    afterEach(async () => {
        for (const db of connections) await db.close().catch(() => undefined);
        connections.length = 0;
        // beforeEach 失败(如连接拒绝)时 admin/schema 可能未就绪;此时不得再抛二次错误掩盖原始失败。
        if (schema && admin) {
            const owned = schema;
            assertOwnedSchema(owned);
            await admin.query(`DROP SCHEMA IF EXISTS ${quote(owned)} CASCADE`);
            schema = null;
        }
        await admin?.close().catch(() => undefined);
        admin = undefined;
    });

    it("two concurrent creates on a fresh secret group both settle without a 500", async () => {
        const first = buildService(await open(true));
        // 第二个连接也 synchronize 同一 schema:TypeORM 对已存在的表不会重复建,安全。
        const second = buildService(await open(false));
        // 确认起点:分组尚不存在,两个事务都会尝试创建它。
        expect(await admin.query(`SELECT COUNT(*)::int AS total FROM ${quote(schema!)}.op_secret_group WHERE name = $1`, ["deploy-targets"]))
            .toEqual([{ total: 0 }]);

        const results = await Promise.allSettled([
            first.targets.create(actor, { name: "alpha", driverKey: "fake", baseUrl: "fake://alpha", credentialToken: "tok-alpha" }),
            second.targets.create(actor, { name: "beta", driverKey: "fake", baseUrl: "fake://beta", credentialToken: "tok-beta" }),
        ]);
        const failures = results.filter(result => result.status === "rejected") as PromiseRejectedResult[];
        for (const failure of failures) {
            const message = String(failure.reason?.message ?? failure.reason);
            expect(message).not.toMatch(/25P02|current transaction is aborted|Internal server error|SECRET_WRITE_CONFLICT/);
        }
        expect(failures).toHaveLength(0);

        const rows = await admin.query(`SELECT name, credential_ref FROM ${quote(schema!)}.${TABLE} ORDER BY name`);
        expect(rows.map(row => row.name)).toEqual(["alpha", "beta"]);
        expect(new Set(rows.map(row => row.credential_ref)).size).toBe(2);
        // 分组只建了一次,两个凭据各自可解析且互不串用。
        expect(await admin.query(`SELECT COUNT(*)::int AS total FROM ${quote(schema!)}.op_secret_group WHERE name = $1`, ["deploy-targets"]))
            .toEqual([{ total: 1 }]);
        const refs = Object.fromEntries(rows.map(row => [row.name, row.credential_ref]));
        await expect(first.secrets.resolve(refs.alpha, "default", "deploy:alpha")).resolves.toBe("tok-alpha");
        await expect(first.secrets.resolve(refs.beta, "default", "deploy:beta")).resolves.toBe("tok-beta");
    });

    it("concurrent creates with the same name: loser gets TARGET_NAME_TAKEN, never 25P02", async () => {
        const first = buildService(await open(true));
        const second = buildService(await open(false));
        const results = await Promise.allSettled([
            first.targets.create(actor, { name: "dupe", driverKey: "fake", baseUrl: "fake://dupe", credentialToken: "tok-1" }),
            second.targets.create(actor, { name: "dupe", driverKey: "fake", baseUrl: "fake://dupe", credentialToken: "tok-2" }),
        ]);
        const fulfilled = results.filter(result => result.status === "fulfilled");
        const rejected = results.filter(result => result.status === "rejected") as PromiseRejectedResult[];
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        const loser = String(rejected[0].reason?.message ?? rejected[0].reason);
        // 必须是受控的 409,而不是裸 23505(哈希索引名)或 25P02(中止事务)。
        expect(loser).toMatch(/TARGET_NAME_TAKEN/);
        expect(loser).not.toMatch(/duplicate key value|IDX_[0-9a-f]{20,}|25P02|current transaction is aborted/);
        expect(rejected[0].reason).toBeInstanceOf(Error);
        expect((rejected[0].reason as { getStatus?: () => number }).getStatus?.()).toBe(409);
        expect(await admin.query(`SELECT COUNT(*)::int AS total FROM ${quote(schema!)}.${TABLE}`)).toEqual([{ total: 1 }]);
    });

    it("writeInternal without an outer transaction recovers from a concurrent group insert (distinct keys)", async () => {
        const a = buildService(await open(true));
        const b = buildService(await open(false));
        // 两个写入使用不同的 key:同一个 ref 的 (group_id,key_name) 唯一冲突按设计不重试,原样传播。
        const refA = `deploy-targets/TOKEN_A_${randomUUID().replace(/-/g, "").toUpperCase()}`;
        const refB = `deploy-targets/TOKEN_B_${randomUUID().replace(/-/g, "").toUpperCase()}`;
        const results = await Promise.allSettled([
            a.secrets.writeInternal(refA, "default", "tok-a", "fixture:a"),
            b.secrets.writeInternal(refB, "default", "tok-b", "fixture:b"),
        ]);
        // 不同 key 并发写:两次都应成功,不得因建组冲突 500;分组只建一次,各自解析到自己的值。
        expect(results.filter(result => result.status === "rejected")).toHaveLength(0);
        expect(await admin.query(`SELECT COUNT(*)::int AS total FROM ${quote(schema!)}.op_secret_group WHERE name = $1`, ["deploy-targets"]))
            .toEqual([{ total: 1 }]);
        await expect(a.secrets.resolve(refA, "default", "fixture:read")).resolves.toBe("tok-a");
        await expect(a.secrets.resolve(refB, "default", "fixture:read")).resolves.toBe("tok-b");
    });

    it("受控屏障:两个事务都观察到分组不存在后,失败方恰好受控重试一次且无外部副作用", async () => {
        const dbA = await open(true);
        const dbB = await open(false);
        const first = buildService(dbA);
        const second = buildService(dbB);
        const refA = `deploy-targets/TOKEN_A_${randomUUID().replace(/-/g, "").toUpperCase()}`;
        const refB = `deploy-targets/TOKEN_B_${randomUUID().replace(/-/g, "").toUpperCase()}`;
        // 让两个事务都停在"已读到分组不存在、尚未 INSERT"的同一点,确保真实的 23505 一定发生。
        // 带超时:屏障未汇合时给出明确失败,而不是挂到 Jest 全局超时。
        let releaseBarrier!: () => void;
        let barrierTimer: ReturnType<typeof setTimeout> | undefined;
        const barrier = new Promise<void>((resolve, reject) => {
            releaseBarrier = resolve;
            barrierTimer = setTimeout(() => reject(new Error("barrier timed out: both transactions never observed a missing group")), 15000);
        });
        barrier.catch(() => undefined);
        const seenMissing = { a: 0, b: 0 };
        const realUniqueViolations: string[] = [];
        const transactionCalls = { a: 0, b: 0 };
        const committed = { a: 0, b: 0 };
        // 直接包装两连接各自的 manager.transaction:在真实的 callback 入口拿到事务 manager,
        // 只对该 manager.getRepository(SecretGroupEntity) 返回的仓库做包装,不碰全局 prototype。
        const wrapTransaction = (db: Connection, side: "a" | "b") => {
            const original = db.manager.transaction.bind(db.manager);
            jest.spyOn(db.manager, "transaction").mockImplementation(async (...args: unknown[]) => {
                transactionCalls[side] += 1;
                const callback = args[args.length - 1] as (manager: EntityManager) => Promise<unknown>;
                const wrappedCallback = async (manager: EntityManager) => {
                    const originalGetRepository = manager.getRepository.bind(manager);
                    (manager as unknown as { getRepository: unknown }).getRepository = ((target: unknown) => {
                        const repo = originalGetRepository(target as never) as Repository<ObjectLiteral>;
                        if (target !== SecretGroupEntity || seenMissing[side] > 0) return repo;
                        const originalFindOne = repo.findOne.bind(repo);
                        repo.findOne = (async (...findArgs: unknown[]) => {
                            const row = await (originalFindOne as (...inner: unknown[]) => Promise<unknown>)(...findArgs);
                            if (!row) {
                                // 仅本连接首次读到不存在时等待;失败方重试后的第二次读取必须放行,否则死锁。
                                seenMissing[side] += 1;
                                if (seenMissing.a + seenMissing.b === 2) releaseBarrier();
                                await barrier;
                            }
                            return row;
                        }) as typeof repo.findOne;
                        return repo;
                    }) as typeof manager.getRepository;
                    return callback(manager);
                };
                try {
                    const result = await original(wrappedCallback as never);
                    committed[side] += 1;
                    return result;
                } catch (error) {
                    const driver = (error as { driverError?: { code?: string }; original?: { code?: string } })?.driverError
                        ?? (error as { original?: { code?: string } })?.original ?? error;
                    const driverError = driver as { code?: string; constraint?: string };
                    if (driverError?.code === "23505") realUniqueViolations.push(String(driverError.constraint));
                    throw error;
                }
            });
        };
        wrapTransaction(dbA, "a");
        wrapTransaction(dbB, "b");
        try {
            const results = await Promise.allSettled([
                first.secrets.writeInternal(refA, "default", "tok-a", "fixture:a"),
                second.secrets.writeInternal(refB, "default", "tok-b", "fixture:b"),
            ]);
            const rejected = results.filter(result => result.status === "rejected") as PromiseRejectedResult[];
            expect(rejected.map(result => String((result.reason as Error)?.message ?? result.reason))).toEqual([]);
            // 两个事务都确实观察到分组不存在 —— 屏障被完整经过,而不是靠 sleep 碰运气。
            expect(seenMissing.a + seenMissing.b).toBeGreaterThanOrEqual(2);
            // 真实发生且仅发生一次 23505,且它必须是 op_secret_group.name 的唯一索引(不是 secret 键/版本/主键):
            // 这证明竞争确实发生在建组上,受控重试只针对这一种冲突。
            expect(realUniqueViolations).toEqual([SECRET_GROUP_NAME_INDEX]);
            expect(transactionCalls.a + transactionCalls.b).toBe(3);
            // 三次事务中恰好两次提交(成功方首次 + 失败方重试),失败方的首次事务回滚、无残留。
            expect(committed.a + committed.b).toBe(2);
            // 真实建组竞争安全恢复:组只有一个,两个 key 各自解析到自己的值,无数据串用。
            expect(await admin.query(`SELECT COUNT(*)::int AS total FROM ${quote(schema!)}.op_secret_group WHERE name = $1`, ["deploy-targets"]))
                .toEqual([{ total: 1 }]);
            expect(await admin.query(`SELECT COUNT(*)::int AS total FROM ${quote(schema!)}.op_secret`)).toEqual([{ total: 2 }]);
            expect(await admin.query(`SELECT COUNT(*)::int AS total FROM ${quote(schema!)}.op_secret_value`)).toEqual([{ total: 2 }]);
            await expect(first.secrets.resolve(refA, "default", "fixture:read")).resolves.toBe("tok-a");
            await expect(first.secrets.resolve(refB, "default", "fixture:read")).resolves.toBe("tok-b");
        } finally {
            if (barrierTimer) clearTimeout(barrierTimer);
            (dbA.manager.transaction as jest.Mock).mockRestore();
            (dbB.manager.transaction as jest.Mock).mockRestore();
        }
    });

    it("注入的与分组名无关的 unique 冲突(非真实 PG 错误)原样传播,不重试", async () => {
        const service = buildService(await open(true));
        const ref = `deploy-targets/TOKEN_${randomUUID().replace(/-/g, "").toUpperCase()}`;
        await service.secrets.writeInternal(ref, "default", "tok-seed", "fixture:seed");
        // 注入一个带真实 PG unique 错误形态的无关冲突(非 op_secret_group.name),
        // writeInternal 必须原样传播且不重试 —— 不能被 SecretWriteConflictError 包装掩盖。
        const unrelated = Object.assign(new Error("duplicate key value violates unique constraint"), {
            code: "23505", driverError: { code: "23505", constraint: "op_secret_value_pkey" },
        });
        const spy = jest.spyOn(service.secrets["values"].manager, "transaction");
        spy.mockRejectedValueOnce(unrelated);
        await expect(service.secrets.writeInternal(ref, "default", "tok-x", "fixture:x")).rejects.toBe(unrelated);
        expect(spy).toHaveBeenCalledTimes(1);
        spy.mockRestore();
    });
});
