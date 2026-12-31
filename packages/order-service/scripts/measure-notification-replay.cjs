"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { mkdtempSync, rmSync } = require("node:fs");
const { cpus, tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
require("reflect-metadata");
require("ts-node").register({ project: join(__dirname, "../tsconfig.json"), transpileOnly: true });
const { createConnection } = require("typeorm");
const {
    CommerceEvent, CommerceFulfillment, CommerceOrder, CommercePayment, CommerceProviderConnection,
    CommerceProviderNotification, CommerceQuote, commerceEntities,
} = require("../src/business/commerce/commerce.entity");
const { CommerceDatabase } = require("../src/business/commerce/commerce.database");
const { CommerceNotifications } = require("../src/business/commerce/commerce-notifications");
const { CommercePaymentService } = require("../src/business/commerce/commerce-payment.service");
const { CommerceOrderService } = require("../src/business/commerce/commerce-order.service");
const { CommerceFulfillmentService } = require("../src/business/commerce/commerce-fulfillment.service");
const { DatabaseOrderEventSink } = require("../src/business/order/services/database-order-event.sink");
const { OrderEventService } = require("../src/business/order/services/order-event.service");
const { commerceMigrations } = require("../src/database.config");

const connectionRef = {
    appKey: "replay", connectionId: "fixture", providerCode: "fixture", accountId: "fixture", mode: "sandbox",
};
const capability = { serviceKey: "fixture-provider", scope: "fixture-provider", capabilityId: "app.fixture-provider.payment", contractMajor: 1 };
const product = { productCode: "service-card", name: "Service card", amountMinor: 700, currency: "USD", fulfillmentServiceKey: "fixture-business" };
const lookupDelayMs = 75;
const scenarios = [
    { name: "steady", events: 48, arrivalIntervalMs: 250, unavailableMs: 0, backlogLimit: 8, oldestLimitMs: 2000, drainLimitMs: 2500 },
    { name: "burst", events: 40, arrivalIntervalMs: 0, unavailableMs: 0, backlogLimit: 40, oldestLimitMs: 8000, drainLimitMs: 8000 },
    { name: "lookup-outage", events: 30, arrivalIntervalMs: 0, unavailableMs: 4000, backlogLimit: 40, oldestLimitMs: 12000, drainLimitMs: 8000 },
];

function percentile95(samples) {
    const ordered = [...samples].sort((a, b) => a - b);
    return Number(ordered[Math.ceil(ordered.length * 0.95) - 1].toFixed(3));
}

class MeasuredCommerceDatabase extends CommerceDatabase {
    wait = [];

    measure(work) {
        const entered = performance.now();
        return manager => {
            this.wait.push(performance.now() - entered);
            return work(manager);
        };
    }

    read(work) {
        return super.read(this.measure(work));
    }

    transaction(work) {
        return super.transaction(this.measure(work));
    }
}

async function seed(connection, count) {
    await connection.manager.insert(CommerceProviderConnection, {
        ...connectionRef, capability, accountLabel: "Isolated fixture", checkoutOrigin: null, salesEnabled: false,
    });
    const notifications = [];
    await connection.transaction(async manager => {
        for (let index = 0; index < count; index += 1) {
            const orderNo = randomUUID();
            const paymentId = randomUUID();
            const quoteId = randomUUID();
            const externalRef = "fixture-" + randomUUID();
            const buyer = { realmKey: "default-client", userId: "fixture-buyer" };
            const { appKey, connectionId, providerCode, mode } = connectionRef;
            await manager.insert(CommerceQuote, { appKey, ...buyer, quoteId, productVersion: 1, snapshot: {
                quoteId, providerCode, mode, connection: { ...connectionRef, capability }, amountMinor: product.amountMinor,
                currency: product.currency, expiresAt: new Date(Date.now() + 300_000).toISOString(),
            } });
            await manager.insert(CommerceOrder, {
                appKey, ...buyer, orderNo, quoteId, product, requestId: "fixture-" + index, status: "pending", kind: "one_time",
                providerCode, connectionId, mode, createdAt: new Date().toISOString(), paidAt: null,
            });
            await manager.insert(CommercePayment, {
                appKey, paymentId, orderNo, source: "initial", attempt: 1, slot: 1, status: "pending",
                providerCode, mode, amountMinor: product.amountMinor, currency: product.currency, externalRef,
            });
            notifications.push({ eventId: randomUUID(), connection: connectionRef, externalRef, kind: "payment", paymentId });
        }
    });
    return notifications;
}

async function measureScenario(workload) {
    const folder = mkdtempSync(join(tmpdir(), "commerce-notification-replay-"));
    let connection;
    let notifications;
    try {
        connection = await createConnection({
            type: "better-sqlite3", database: join(folder, "replay.sqlite"),
            entities: commerceEntities, migrations: commerceMigrations, migrationsRun: true, synchronize: false,
        });
        const eventsToReplay = await seed(connection, workload.events);
        const db = new MeasuredCommerceDatabase(connection);
        const events = new OrderEventService(new DatabaseOrderEventSink(connection.getRepository(CommerceEvent)));
        const orders = new CommerceOrderService(db, events);
        const fulfillment = new CommerceFulfillmentService(db, events);
        let failures = 0;
        const failureEndsAt = Date.now() + workload.unavailableMs;
        const registry = {
            async forConnection(ref) {
                assert.equal(ref.connectionId, connectionRef.connectionId);
                return {
                    async query(payment) {
                        await delay(lookupDelayMs);
                        if (Date.now() < failureEndsAt) {
                            failures += 1;
                            throw new Error("Isolated provider lookup unavailable");
                        }
                        return {
                            ...payment, status: "succeeded", evidence: {
                                state: "captured", providerStatus: "completed", amountMinor: payment.amountMinor, currency: payment.currency,
                                externalTransactionId: payment.externalRef, externalAttemptId: payment.paymentId, capturedAt: new Date().toISOString(),
                            },
                        };
                    },
                };
            },
        };
        const payments = new CommercePaymentService(db, registry, events, orders, fulfillment);
        notifications = new CommerceNotifications(db, registry, payments, undefined, undefined, events);
        const started = Date.now();
        notifications.onModuleInit();
        let replayFinished = false;
        let lastArrival;
        let replayError;
        const replay = (async () => {
            if (workload.arrivalIntervalMs) {
                for (const [index, event] of eventsToReplay.entries()) {
                    await delay(Math.max(0, started + index * workload.arrivalIntervalMs - Date.now()));
                    await notifications.receiveProvider(capability.serviceKey, event);
                }
            } else {
                await Promise.all(eventsToReplay.map(event => notifications.receiveProvider(capability.serviceKey, event)));
            }
            lastArrival = Date.now();
        })().catch(error => { replayError = error; }).finally(() => { replayFinished = true; });

        let rows;
        let peakBacklog = 0;
        let oldestPendingMs = 0;
        const repository = connection.getRepository(CommerceProviderNotification);
        while (Date.now() - started < 35_000) {
            if (replayError) throw replayError;
            rows = await db.read(manager => manager.find(CommerceProviderNotification));
            const pending = rows.filter(row => !row.processedAt);
            peakBacklog = Math.max(peakBacklog, pending.length);
            for (const item of pending) oldestPendingMs = Math.max(oldestPendingMs, Date.now() - Date.parse(item.receivedAt));
            if (replayFinished && rows.length === workload.events && !pending.length) break;
            await delay(100);
        }
        await replay;
        if (replayError) throw replayError;
        await notifications.onModuleDestroy();
        notifications = undefined;
        rows = await repository.find();
        assert.equal(rows.filter(row => row.outcome === "verified").length, workload.events);
        assert.equal(await connection.getRepository(CommercePayment).count({ status: "succeeded" }), workload.events);
        assert.equal(await connection.getRepository(CommerceOrder).count({ status: "paid" }), workload.events);
        assert.equal(await connection.getRepository(CommerceFulfillment).count(), workload.events);
        if (workload.unavailableMs) assert(failures > 0);
        const finished = Math.max(...rows.map(row => Date.parse(row.processedAt)));
        const totalMs = finished - started;
        const drainMs = Math.max(0, finished - Math.max(lastArrival, failureEndsAt));
        oldestPendingMs = Math.max(oldestPendingMs, ...rows.map(row => Date.parse(row.processedAt) - Date.parse(row.receivedAt)));
        const queue95Ms = percentile95(db.wait);
        return {
            ...workload, verified: rows.length, failures, totalAttempts: rows.reduce((sum, row) => sum + row.attempts, 0),
            effectivePerSecond: Number((rows.length / (totalMs / 1000)).toFixed(2)),
            totalMs, peakBacklog, oldestPendingMs, drainMs, sqliteSamples: db.wait.length, queue95Ms,
            queueMaxMs: Number(Math.max(...db.wait).toFixed(3)),
            passed: peakBacklog <= workload.backlogLimit && oldestPendingMs <= workload.oldestLimitMs &&
                drainMs <= workload.drainLimitMs && queue95Ms <= 25,
        };
    } finally {
        if (notifications) await notifications.onModuleDestroy();
        if (connection) await connection.close();
        rmSync(folder, { recursive: true, force: true });
    }
}

(async () => {
    const runs = [];
    for (const scenario of scenarios) runs.push(await measureScenario(scenario));
    console.log(JSON.stringify({
        environment: { node: process.version, platform: process.platform, arch: process.arch, cpu: cpus()[0]?.model },
        lookupDelayMs, sqliteQueue95LimitMs: 25, runs,
    }, null, 2));
    if (runs.some(run => !run.passed)) process.exitCode = 1;
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
