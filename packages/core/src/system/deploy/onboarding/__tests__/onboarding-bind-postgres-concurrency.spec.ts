import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { Connection, ConnectionOptions, EntityManager, createConnection } from "typeorm";
import type { ObjectLiteral, Repository } from "typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { RepositoryProviderOnboardingMcp1797300000000 } from "../../../../migrations/1797300000000-RepositoryProviderOnboardingMcp";
import { ONBOARDING_ENTITIES } from "../onboarding.entity";
import type { RepositoryBinder } from "../onboarding-flow.service";

/**
 * PostgreSQL 真实事务并发回归:同一新 commandId 并发时,普通预留(先命令后回执)与重绑接管
 * (修复前先锁/删旧回执再插入新命令)可形成 40P01 死锁。修复后统一为 command → receipt 的锁顺序。
 *
 * 仅在显式开启时运行;每个用例独占随机 schema,拒绝预存在数据,只清理自己创建的 schema。
 */
const SCHEMA_PREFIX = "mosaic_bind_concurrency_test_";
const COMMAND_TABLE = "op_onboarding_command";
const enabled = process.env.MOSAIC_TEST_BIND_CONCURRENCY_POSTGRES === "true";
const describePostgres = enabled ? describe : describe.skip;
if (enabled) process.env.DATABASE_PROVIDER = "postgresql";

// 实体主键类型在模块加载时按 provider 固化;开启 PG 时必须在加载实体前设置,故用 require。
const { OnboardingFlowService } = require("../onboarding-flow.service") as typeof import("../onboarding-flow.service");
const { OnboardingBindReceiptEntity, OnboardingCommandEntity, OnboardingFlowEntity, OnboardingCallbackTicketEntity } =
    require("../onboarding.entity") as typeof import("../onboarding.entity");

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
            database: process.env.MOSAIC_TEST_POSTGRES_DATABASE || "mosaic_bind_concurrency_test" } as ConnectionOptions;
    } finally {
        if (previous === undefined) delete process.env.DATABASE_PROVIDER;
        else process.env.DATABASE_PROVIDER = previous;
    }
}

const identity = { actorId: "actor-1", clientId: "client-1" };

/** 每个连接一套独立服务实例,模拟两个并发请求各自的进程内单例。 */
function buildService(db: Connection) {
    return new OnboardingFlowService(
        db.getRepository(OnboardingFlowEntity), db.getRepository(OnboardingCommandEntity),
        db.getRepository(OnboardingCallbackTicketEntity), db.getRepository(OnboardingBindReceiptEntity));
}

/** A bounded barrier that lets a test pause one request at a precise point and release it later. */
function barrier(timeoutMs = 15_000) {
    let release!: () => void;
    let reached!: () => void;
    const bounded = (promise: Promise<void>, what: string) => new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`barrier timed out waiting for ${what}`)), timeoutMs);
        promise.then(() => { clearTimeout(timer); resolve(); }, error => { clearTimeout(timer); reject(error); });
    });
    const releasedRaw = new Promise<void>(resolve => { release = resolve; });
    const arrivedRaw = new Promise<void>(resolve => { reached = resolve; });
    const released = bounded(releasedRaw, "release");
    const arrived = bounded(arrivedRaw, "arrival");
    released.catch(() => undefined); arrived.catch(() => undefined);
    return { released, arrived, release, reached };
}

describePostgres("OnboardingFlowService bind PostgreSQL transaction concurrency", () => {
    jest.setTimeout(90_000);
    let admin: Connection | undefined;
    let schema: string | null = null;
    let adminOptions: ConnectionOptions | undefined;
    const connections: Connection[] = [];

    async function open() {
        // synchronize is deliberately false: the tables must come from the real migration, never from entity metadata,
        // so a migration that drifts from the entities fails here instead of being silently repaired.
        const db = await createConnection({ ...adminOptions!, name: randomUUID(), entities: ONBOARDING_ENTITIES, synchronize: false,
            schema: schema!, extra: { options: `-c search_path=${schema}` } } as ConnectionOptions);
        connections.push(db);
        return db;
    }

    beforeEach(async () => {
        adminOptions = postgresOptions();
        const connection = await createConnection({ ...adminOptions, name: randomUUID(), entities: [], synchronize: false } as ConnectionOptions);
        admin = connection;
        const existing = await connection.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`public.${COMMAND_TABLE}`]);
        if (existing[0]?.present === true || existing[0]?.present === "t" || existing[0]?.present === 1)
            throw new Error(`Refusing to run: ${adminOptions.database} already has public.${COMMAND_TABLE}. Point the test at a disposable database.`);
        const created = `${SCHEMA_PREFIX}${randomUUID().replace(/-/g, "")}`;
        assertOwnedSchema(created);
        await connection.query(`CREATE SCHEMA ${quote(created)}`);
        schema = created;
        // The onboarding tables are created by the REAL migration, executed through a dedicated connection whose
        // ConnectionOptions carry `schema` + `search_path`. TypeORM getTable/hasTable resolve the schema from the
        // connection options (not from a session SET search_path), so running the migration on the admin connection
        // made createTable land in the random schema while getTable looked in public and failed. This connection is
        // the ONLY thing that touches the schema; the admin connection is used for CREATE/DROP SCHEMA and assertions.
        const migrationConnection = await open();
        const runner = migrationConnection.createQueryRunner();
        try {
            await new RepositoryProviderOnboardingMcp1797300000000().up(runner);
        } finally {
            await runner.release();
        }
        // Prove the migration landed in the isolated schema and left public untouched before any test logic runs.
        const tables = await connection.query(
            `SELECT table_name FROM information_schema.tables WHERE table_schema = $1 AND table_name = ANY($2::text[]) ORDER BY table_name`,
            [created, ["op_onboarding_flow", "op_onboarding_command", "op_onboarding_bind_receipt", "op_onboarding_callback_ticket"]]);
        expect(tables.map(row => row.table_name)).toEqual(["op_onboarding_bind_receipt", "op_onboarding_callback_ticket", "op_onboarding_command", "op_onboarding_flow"]);
        expect(await connection.query(`SELECT to_regclass($1) IS NOT NULL AS present`, [`public.${COMMAND_TABLE}`]))
            .toEqual([{ present: false }]);
    });

    afterEach(async () => {
        for (const db of connections) await db.close().catch(() => undefined);
        connections.length = 0;
        if (schema && admin) {
            const owned = schema;
            assertOwnedSchema(owned);
            await admin.query(`DROP SCHEMA IF EXISTS ${quote(owned)} CASCADE`);
            schema = null;
        }
        await admin?.close().catch(() => undefined);
        admin = undefined;
    });

    it("同一新 commandId 并发:普通预留与重绑接管按 command → receipt 顺序交错,无 40P01,只绑定一次", async () => {
        const dbA = await open();
        const dbB = await open();
        const serviceA = buildService(dbA);
        const serviceB = buildService(dbB);
        const commandId = randomUUID();
        const instanceKey = "a".repeat(64);
        const remoteId = "42";
        const input = { ...identity, commandId, connectionId: randomUUID(), remoteId, expectedNamespaceId: "7", instanceKey };

        // A pauses inside the plain reservation AFTER `INSERT command` succeeded and BEFORE `INSERT receipt`.
        const receiptGate = barrier();
        // B pauses inside the takeover transaction AFTER lockExisting and BEFORE `INSERT command`.
        const commandGate = barrier();
        const repositoryId = randomUUID();
        let bindCalls = 0;
        const shared = {
            atomicLocal: true as const,
            verify: async () => undefined,
            bind: async value => { bindCalls += 1; return { ...value, repositoryId }; },
        };
        // `admit` runs AFTER both inserts, so it is NOT the receipt race point. The barriers below instead wrap the
        // transaction-scoped repositories (manager.getRepository) so the pause is exactly before the INSERT statement.
        const binderA: RepositoryBinder = { ...shared };
        // B passes its plain reservation, collides on the command unique index once A has inserted, and reaches the
        // takeover path; lockExisting reports an exact unbound row so the takeover branch runs.
        const binderB: RepositoryBinder = { ...shared, lockExisting: async () => false };

        // Seed a stale "created but locally unbound" receipt so the takeover path is reachable.
        const oldCommandId = randomUUID();
        const oldReceiptId = randomUUID();
        await admin!.query(`INSERT INTO ${quote(schema!)}.op_onboarding_command
            (id, created_at, updated_at, actor_id, client_id, command_scope, command_id, flow_id, command_type, fingerprint, state, result_json, failure_code, completed_at)
            VALUES ($1, NOW(), NOW(), $2, $3, $4, $5, NULL, $6, $7, $8, $9::jsonb, NULL, NOW())`,
            [randomUUID(), identity.actorId, identity.clientId, "root", oldCommandId, "bind", "f".repeat(64), "completed",
                JSON.stringify({ state: "created", receiptId: oldReceiptId, repositoryId })]);
        await admin!.query(`INSERT INTO ${quote(schema!)}.op_onboarding_bind_receipt
            (id, created_at, updated_at, actor_id, client_id, command_id, connection_id, remote_id, expected_namespace_id, instance_key, repository_id, fingerprint, state, failure_code)
            VALUES ($1, NOW(), NOW(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULL)`,
            [oldReceiptId, identity.actorId, identity.clientId, oldCommandId, input.connectionId, remoteId, "7", instanceKey, repositoryId, "f".repeat(64), "created"]);

        // Pause each connection exactly before its first INSERT of the given entity inside a transaction. This is
        // the precise race point; the binder callbacks (admit/lockExisting) run at different SQL positions and cannot
        // express "between INSERT command and INSERT receipt".
        // ONE prototype spy routes both connections so restore order cannot leave a wrapper behind.
        const originalGetRepository = EntityManager.prototype.getRepository;
        const paused = new Set<string>();
        // B issues TWO command inserts: the plain reservation (which must really fail on the seeded receipt) and the
        // takeover reservation. Only the SECOND one is the deadlock-relevant point, so skip the first.
        // Counted at ENTRY of each command insert; the counter is already 2 when the second one is parked at the gate.
        let bCommandInserts = 0;
        // The backend pid of the transaction that performs B command insert, read THROUGH that transaction query runner
        // so it is the exact session that will wait on the lock (pool connections are not assumed).
        let bBackendPid: number | undefined;
        // Same for A: its backend pid is captured inside the receipt-insert barrier so the blocking assertion can
        // require that it is A (not just "some session") that holds the lock B waits on.
        let aBackendPid: number | undefined;
        const getRepositorySpy = jest.spyOn(EntityManager.prototype, "getRepository").mockImplementation(function (
            this: EntityManager, target: string | Function | (new () => unknown)
        ): Repository<ObjectLiteral> {
            const repo = originalGetRepository.call(this, target as never) as Repository<ObjectLiteral>;
            if (!this.queryRunner?.isTransactionActive) return repo;
            const key = this.connection.name === dbA.name && target === OnboardingBindReceiptEntity ? "A:receipt"
                : this.connection.name === dbB.name && target === OnboardingCommandEntity ? "B:command" : null;
            if (!key) return repo;
            const gate = key === "A:receipt" ? receiptGate : commandGate;
            const originalInsert = repo.insert.bind(repo);
            repo.insert = (async (...args: unknown[]) => {
                if (key === "B:command") { bCommandInserts += 1; if (bCommandInserts !== 2) return (originalInsert as (...i: unknown[]) => Promise<unknown>)(...args); }
                if (!paused.has(key)) {
                    paused.add(key);
                    if (key === "A:receipt" || key === "B:command") {
                        const rows = await this.queryRunner!.query("SELECT pg_backend_pid()::int AS pid") as Array<{ pid: number }>;
                        if (key === "A:receipt") aBackendPid = Number(rows[0]?.pid); else bBackendPid = Number(rows[0]?.pid);
                    }
                    gate.reached(); await gate.released;
                }
                return (originalInsert as (...insertArgs: unknown[]) => Promise<unknown>)(...args);
            }) as typeof repo.insert;
            return repo;
        });
        let resultA: Promise<unknown> | undefined;
        let resultB: Promise<unknown> | undefined;
        let observedWait = false;
        try {
            // Request B: its plain reservation REALLY fails (receipt collides with the seeded receipt), it enters
            // recoverContestedBind, and pauses in the TAKEOVER transaction right BEFORE inserting its command.
            resultB = serviceB.bind(input, binderB).catch(error => error);
            await commandGate.arrived;
            // The gate is reached on the SECOND command insert of B (the takeover reservation): the first one was the
            // plain reservation, which really failed on the seeded receipt before recoverContestedBind ran.
            expect(bCommandInserts).toBe(2);
            // Request A: plain reservation. It inserts its command, then pauses BEFORE its receipt insert.
            resultA = serviceA.bind(input, binderA).catch(error => error);
            await receiptGate.arrived;
            // Release B: INSERT command now contends with A on uq_onboarding_command and must WAIT for A.
            commandGate.release();
            // Prove the wait is REAL on PostgreSQL before releasing A: poll pg_stat_activity for a backend blocked on a
            // lock while touching op_onboarding_command. (Before the fix B would instead hold the old receipt row and
            // A would wait on it → 40P01; this is the interleaving that used to deadlock.)
            // The check is EXACT, not "any session in this database": B own backend pid must be in Lock wait AND
            // pg_blocking_pids(B) must contain A own backend pid. No other query is consulted.
            expect(bBackendPid).toEqual(expect.any(Number));
            expect(aBackendPid).toEqual(expect.any(Number));
            expect(aBackendPid).not.toEqual(bBackendPid);
            const deadline = Date.now() + 10_000;
            while (Date.now() < deadline) {
                const waiting = await admin!.query(
                    `SELECT wait_event_type AS "waitEventType", pg_blocking_pids(pid) AS blockers, query AS query
                     FROM pg_stat_activity WHERE pid = $1`, [bBackendPid]);
                const row = waiting[0];
                // pg_blocking_pids is int4[]: the driver normally parses it to number[]. Tolerate the "{1,2}" text
                // form some pg deployments return for arrays so the assertion never silently passes on a string.
                const blockers = Array.isArray(row?.blockers) ? row.blockers.map(Number)
                    : typeof row?.blockers === "string" ? (row.blockers as string).replace(/[{}]/g, "").split(",").filter(Boolean).map(Number) : [];
                if (row?.waitEventType === "Lock" && blockers.includes(aBackendPid!)) { observedWait = true; break; }
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            expect(observedWait).toBe(true);
            // Release A: INSERT receipt collides with the seeded receipt (uq_onboarding_bind_remote), A rolls back,
            // which releases the command index entry so B proceeds, locks the stale receipt, deletes and re-inserts it.
            receiptGate.release();
        } finally {
            // Always unblock both requests, even if an assertion or a driver error interrupts the interleaving.
            commandGate.release();
            receiptGate.release();
        }
        let a: unknown; let b: unknown;
        try {
            [a, b] = await Promise.all([resultA!, resultB!]);
        } finally {
            getRepositorySpy.mockRestore();
        }

        // No deadlock surfaced as a raw driver error, and neither request failed with a driver-level error.
        for (const value of [a, b]) {
            const text = String((value as { message?: string })?.message ?? value);
            expect(text).not.toMatch(/40P01|deadlock detected|23505|duplicate key value/i);
        }
        // B (the takeover) wins with a created view. A may either recover that same view or surface a controlled
        // in-progress error; a driver error is never acceptable (already asserted above).
        const viewB = b as { state?: string; repositoryId?: string; receiptId?: string };
        expect(viewB.state).toBe("created");
        expect(viewB.repositoryId).toBe(repositoryId);
        const aCode = (a as { code?: string })?.code;
        if (aCode) expect(aCode).toBe("SETUP_COMMAND_IN_PROGRESS");
        else expect(a).toEqual(b);
        // Exactly one command row for this commandId and it is the completed one; the historical seed stays intact.
        const commands = await admin!.query(`SELECT state, result_json FROM ${quote(schema!)}.op_onboarding_command WHERE command_id = $1`, [commandId]);
        // Exactly one receipt claims the remote identity: it is the NEW created receipt bound to THIS command.
        const receipts = await admin!.query(
            `SELECT id, command_id, state, repository_id FROM ${quote(schema!)}.op_onboarding_bind_receipt WHERE instance_key = $1 AND remote_id = $2`,
            [instanceKey, remoteId]);
        expect(receipts).toHaveLength(1);
        expect(receipts[0]).toMatchObject({ command_id: commandId, state: "created", repository_id: repositoryId });
        expect(receipts[0].id).not.toBe(oldReceiptId);
        expect(commands).toHaveLength(1);
        expect(commands[0].state).toBe("completed");
        // result_json is a jsonb column; the raw driver returns it as a JSON string, so parse before asserting.
        // The full semantic check is kept: state, repositoryId AND the receipt linkage must all match the new receipt.
        const commandResult = typeof commands[0].result_json === "string" ? JSON.parse(commands[0].result_json) : commands[0].result_json;
        expect(commandResult).toMatchObject({ state: "created", repositoryId, receiptId: receipts[0].id });
        // The non-idempotent remote bind ran exactly once.
        expect(bindCalls).toBe(1);
        // A retry with the SAME command (whoever lost) MUST recover the same created result: no second bind, no deadlock.
        const recovered = await serviceA.bind(input, binderB).catch(error => error);
        expect(String((recovered as { message?: string })?.message ?? recovered)).not.toMatch(/40P01|deadlock detected/i);
        expect(recovered).toEqual(b);
        expect(bindCalls).toBe(1);
    });
});
