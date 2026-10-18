import "reflect-metadata";
import { randomUUID } from "crypto";
import { createConnection } from "typeorm";
import { StoragePolicy } from "./storage.entity";
import { StorageTransactions } from "./storage-transaction.service";

const testMySQL = process.env.MOSAIC_STORAGE_TEST_MYSQL_PORT ? it : it.skip;
testMySQL("rejects a stale editor across independent MySQL pools using the database gate", async () => {
    const options = { type: "mysql" as const, host: "127.0.0.1", port: Number(process.env.MOSAIC_STORAGE_TEST_MYSQL_PORT), username: "root", password: process.env.MOSAIC_STORAGE_TEST_MYSQL_PASSWORD, database: "storage_acceptance", synchronize: false, entities: [StoragePolicy] };
    const first = await createConnection({ ...options, name: randomUUID() }), second = await createConnection({ ...options, name: randomUUID() });
    try {
        const a = new StorageTransactions(first), b = new StorageTransactions(second);
        await a.run(async () => undefined);
        const current = await first.getRepository(StoragePolicy).findOneOrFail("main");
        const results = await Promise.allSettled([a.run(async (_, policy) => { policy.configRevision++; policy.rules.media = "first-editor"; }, current.configRevision), b.run(async (_, policy) => { policy.configRevision++; policy.rules.media = "second-editor"; }, current.configRevision)]);
        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        const rejected = results.find(result => result.status === "rejected") as PromiseRejectedResult;
        expect(rejected.reason.getStatus()).toBe(409);
        expect((await first.getRepository(StoragePolicy).findOneOrFail("main")).configRevision).toBe(current.configRevision + 1);
    } finally { await second.close(); await first.close(); }
}, 30000);
