import "reflect-metadata";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { Connection, ConnectionOptions, createConnection } from "typeorm";
import { NotificationDelivery1796000100000 } from "../../../migrations/1796000100000-NotificationDelivery";
import {
    NotificationAttemptEntity, NotificationEventEntity, NotificationMessageEntity, NotificationQuotaEntity,
} from "../notification-delivery.entity";
import { AuthorizedNotification, NotificationDeliveryPlan, NotificationDeliveryService } from "../notification-delivery.service";

const engines = ["sqlite", ...(process.env.MESSAGE_TEST_POSTGRES_PORT ? ["postgres"] : []),
    ...(process.env.MESSAGE_TEST_MYSQL_PORT ? ["mysql"] : [])];
const entities = [NotificationMessageEntity, NotificationAttemptEntity, NotificationEventEntity, NotificationQuotaEntity];
const command = (key: string): AuthorizedNotification => ({
    origin: "service", sourceId: "reporting", sceneKey: "report-ready", idempotencyKey: key,
    recipient: "fixture-recipient@example.test", variables: { code: "fixture-otp-908734" },
    deadlineAtMs: Date.now() + 5_000,
});
const planFor = (send: NotificationDeliveryPlan["send"], connectionId = "connection-one"): NotificationDeliveryPlan => ({
    connectionId, connectionRevision: "1", policyRevision: "1", templateRevision: "report-ready:1", locale: "en-US",
    assertCurrent: async () => undefined, send,
});

describe.each(engines)("durable notification delivery on %s", (engine) => {
    let db: Connection;
    let other: Connection;
    let dir: string;
    let options: ConnectionOptions;
    let previousKey: string | undefined;
    const migration = new NotificationDelivery1796000100000();

    beforeAll(async () => {
        previousKey = process.env.AUTH_SECRET_ENCRYPTION_KEY;
        process.env.AUTH_SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 10).toString("base64");
        dir = await mkdtemp(join(tmpdir(), "mosaic-delivery-"));
        const dbOptions = engine === "sqlite" ? { type: "better-sqlite3", database: join(dir, "messages.sqlite") } : {
            type: engine, host: "127.0.0.1", username: "mosaic_test", password: "fixture-only", database: "mosaic_test",
            port: Number(engine === "postgres" ? process.env.MESSAGE_TEST_POSTGRES_PORT : process.env.MESSAGE_TEST_MYSQL_PORT),
        };
        options = { ...dbOptions, entities, synchronize: false } as ConnectionOptions;
        db = await createConnection({ ...options, name: randomUUID() });
        const runner = db.createQueryRunner();
        await migration.up(runner);
        await runner.release();
        other = await createConnection({ ...options, name: randomUUID() });
    });

    afterAll(async () => {
        if (other?.isConnected) await other.close();
        if (db?.isConnected) {
            const runner = db.createQueryRunner();
            await migration.down(runner);
            await runner.release();
            await db.close();
        }
        if (previousKey === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY;
        else process.env.AUTH_SECRET_ENCRYPTION_KEY = previousKey;
        if (dir) await rm(dir, { recursive: true, force: true });
    });

    it("claims once across independent connections and does not re-resolve a changed connection on replay", async () => {
        let release: () => void;
        let entered: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; });
        const gate = new Promise<void>(resolve => { release = resolve; });
        const supplier = jest.fn(async () => {
            entered();
            await gate;
            return { state: "accepted" as const, providerMessageId: "receipt-first" };
        });
        const differentConnection = jest.fn(async () => planFor(supplier, "replacement-connection"));
        const input = command("first-message");
        const sending = new NotificationDeliveryService(db).dispatch(input, async () => planFor(supplier));
        // Both server instances enter the request path while the winning supplier call is in flight.
        await started;
        const duplicate = await new NotificationDeliveryService(other).dispatch(input, differentConnection);
        expect(duplicate.state).toBe("received");
        const attempt = await db.manager.findOneOrFail(NotificationAttemptEntity, { messageId: duplicate.messageId });
        expect(attempt.connectionId).toBe("connection-one");
        release();
        await expect(sending).resolves.toEqual({ messageId: duplicate.messageId, state: "accepted", accepted: true });
        await expect(new NotificationDeliveryService(other).dispatch(input, differentConnection))
            .resolves.toEqual({ messageId: duplicate.messageId, state: "accepted", accepted: true });
        await expect(new NotificationDeliveryService(other).dispatch({ ...input, variables: { code: "other" } }, differentConnection))
            .rejects.toThrow("MESSAGE_IDEMPOTENCY_CONFLICT");
        expect(differentConnection).not.toHaveBeenCalled();
        expect(supplier).toHaveBeenCalledTimes(1);
        const stored = JSON.stringify([await db.manager.find(NotificationMessageEntity), await db.manager.find(NotificationAttemptEntity)]);
        expect(stored).not.toContain("fixture-otp-908734");
        expect(stored).not.toContain("fixture-recipient@example.test");
    });

    it("uses the database uniqueness constraint when both SQL connections select before claiming", async () => {
        if (engine === "sqlite") return; // the C++ binding may block a same-process synchronous writer
        let release: () => void;
        const barrier = new Promise<void>(resolve => { release = resolve; });
        let selected = 0;
        const supplier = jest.fn(async () => ({ state: "accepted" as const, providerMessageId: "receipt-concurrent" }));
        const resolvePlan = async () => {
            if (++selected === 2) release();
            await barrier;
            return planFor(supplier);
        };
        const input = command("race-at-insert");
        const results = await Promise.all([db, other].map(connection => new NotificationDeliveryService(connection).dispatch(input, resolvePlan)));
        expect(results[0].messageId).toBe(results[1].messageId);
        expect(supplier).toHaveBeenCalledTimes(1);
        expect(await db.manager.count(NotificationAttemptEntity, { messageId: results[0].messageId })).toBe(1);
    });

    it("leaves a timed-out attempt unconfirmed and does not submit again in a new service instance", async () => {
        const supplier = jest.fn(async () => new Promise<never>(() => undefined));
        const input = { ...command("timeout"), deadlineAtMs: Date.now() + 500 };
        const ledger = new NotificationDeliveryService(db);
        const initial = await ledger.dispatch(input, async () => planFor(supplier));
        expect(initial).toMatchObject({ state: "unknown", accepted: false });
        await other.close();
        other = await createConnection({ ...options, name: randomUUID() });
        await expect(new NotificationDeliveryService(other).dispatch({ ...input, deadlineAtMs: Date.now() + 1_000 }, async () => planFor(supplier)))
            .resolves.toEqual(initial);
        expect(supplier).toHaveBeenCalledTimes(1);
    });

    it("does not observe an incomplete claim through a shared SQLite connection", async () => {
        if (engine !== "sqlite") return;
        let unlock: () => void;
        let entered: () => void;
        const locked = new Promise<void>(resolve => { entered = resolve; });
        const lock = new Promise<void>(resolve => { unlock = resolve; });
        const send = jest.fn(async () => ({ state: "accepted" as const, providerMessageId: "receipt-shared-handle" }));
        const ledger = new NotificationDeliveryService(db);
        const input = command("shared-handle");
        const first = ledger.dispatch(input, async () => ({
            ...planFor(send),
            assertCurrent: async () => { entered(); await lock; },
        }));
        await locked;
        const duplicate = ledger.dispatch(input, async () => planFor(send));
        unlock();
        const ids = (await Promise.all([first, duplicate])).map(result => result.messageId);
        expect(ids[0]).toBe(ids[1]);
        expect(send).toHaveBeenCalledTimes(1);
    });

    it("materializes a crashed attempt as unknown without calling a provider", async () => {
        const messageId = randomUUID();
        const attemptId = randomUUID();
        await db.manager.insert(NotificationMessageEntity, {
            id: messageId, origin: "auth", sourceId: "invites", sceneKey: "admin-invitation",
            dedupeKey: randomUUID(), fingerprint: "fixture", policyRevision: "1", state: "received", createdAtMs: Date.now() - 5_000,
        });
        await db.manager.insert(NotificationAttemptEntity, {
            id: attemptId, messageId, sequence: 1, connectionId: "connection-one", connectionRevision: "1",
            templateRevision: "admin-invitation:1", locale: "en-US", maskedRecipient: "••••", state: "received",
            deadlineAtMs: Date.now() - 500,
        });
        await expect(new NotificationDeliveryService(other).readResult(messageId)).resolves.toEqual({ messageId, state: "unknown", accepted: false });
        expect(await db.manager.count(NotificationEventEntity, { attemptId, state: "unknown" })).toBe(1);
    });

    it("rolls back a claim that cannot reserve quota or no longer has an active route", async () => {
        const ledger = new NotificationDeliveryService(db);
        const send = jest.fn(async () => ({ state: "accepted" as const, providerMessageId: "receipt-limit" }));
        const route = planFor(send);
        const first = command("quota-first");
        const limit = { ...route, quota: { key: "fixture-global-limit", maxPerMinute: 1 } };
        const stale = { ...route, assertCurrent: async () => { throw new Error("route-revision-changed"); } };
        await expect(ledger.dispatch(first, async () => stale)).rejects.toThrow("route-revision-changed");
        const sent = await ledger.dispatch(first, async () => limit);
        await expect(ledger.dispatch(first, async () => limit)).resolves.toEqual(sent);
        await expect(ledger.dispatch(command("quota-next"), async () => limit)).rejects.toThrow("MESSAGE_QUOTA_EXCEEDED");
        expect(send).toHaveBeenCalledTimes(1);
    });
});
