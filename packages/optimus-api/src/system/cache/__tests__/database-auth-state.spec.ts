import "reflect-metadata";
import { createConnection, Connection } from "typeorm";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { randomUUID } from "crypto";
import { DatabaseAuthState1792100000000 } from "../../../migrations/1792100000000-DatabaseAuthState";
import { AuthStateEntryEntity } from "../auth-state-entry.entity";
import { DatabaseAuthStateService } from "../database-auth-state.service";
import { createAtomicCacheServiceFromEnv, createCacheServiceFromEnv } from "../cache.factory";

describe("persistent authentication state across SQLite connections", () => {
    let directory: string, path: string, connections: Connection[], stores: DatabaseAuthStateService[];
    const open = () => createConnection({ name: randomUUID(), type: "better-sqlite3", database: path, entities: [AuthStateEntryEntity], migrations: [DatabaseAuthState1792100000000], synchronize: false });
    beforeEach(async () => {
        directory = mkdtempSync(join(tmpdir(), "mosaic-auth-state-")); path = join(directory, "state.sqlite");
        const first = await open(); await first.runMigrations(); await first.query("PRAGMA journal_mode=WAL");
        connections = [first, await open()]; stores = connections.map(db => new DatabaseAuthStateService(db));
    });
    afterEach(async () => {
        for (const db of connections) if (db.isConnected) await db.close();
        rmSync(directory, { recursive: true, force: true });
    });
    it("allows one creator and one consumer across competing connections", async () => {
        const created = await Promise.all(Array.from({ length: 32 }, (_, i) => stores[i % 2].setIfAbsent("ticket", "one", { verified: true }, { ttlSeconds: 60 })));
        expect(created.filter(Boolean)).toHaveLength(1);
        const consumed = await Promise.all(Array.from({ length: 32 }, (_, i) => stores[i % 2].consume("ticket", "one")));
        expect(consumed.filter(result => result.hit)).toEqual([{ hit: true, value: { verified: true } }]);
        expect(await stores[0].consume("ticket", "one")).toEqual({ hit: false });
    }, 30000);
    it("counts concurrent requests exactly without extending the original window", async () => {
        await stores[0].increment("rate", "one", 60);
        const before = (await connections[0].getRepository(AuthStateEntryEntity).find())[0].expiresAt;
        const counts = await Promise.all(Array.from({ length: 64 }, (_, i) => stores[i % 2].increment("rate", "one", 120)));
        expect(counts.sort((a, b) => a - b)).toEqual(Array.from({ length: 64 }, (_, i) => i + 2));
        expect((await connections[0].getRepository(AuthStateEntryEntity).find())[0].expiresAt).toBe(before);
        expect(await stores[1].get("rate", "one")).toEqual({ hit: true, value: 65 });
    }, 30000);
    it("rejects expired reads and consumption, renews expired keys and resets counters", async () => {
        await stores[0].set("ticket", "old", "expired", { ttlSeconds: 0 });
        expect(await stores[1].get("ticket", "old")).toEqual({ hit: false });
        expect(await stores[1].consume("ticket", "old")).toEqual({ hit: false });
        expect(await stores[1].ttl("ticket", "old")).toEqual({ exists: false });
        expect(await stores[1].setIfAbsent("ticket", "old", "new", { ttlSeconds: 60 })).toBe(true);
        await stores[0].set("rate", "expired", 99, { ttlSeconds: 0 });
        expect(await stores[1].increment("rate", "expired", 60)).toBe(1);
    });
    it("cleans only expired rows, isolates escaped namespaces and never evicts live entries", async () => {
        await stores[0].set("a:b", "c", "first"); await stores[0].set("a", "b:c", "second");
        await stores[0].set("expired", "only", true, { ttlSeconds: 0 });
        for (let i = 0; i < 1001; i++) await stores[0].set("retained", String(i), i);
        await stores[0].purgeExpired();
        expect(await stores[1].get("a:b", "c")).toEqual({ hit: true, value: "first" });
        expect(await stores[1].get("a", "b:c")).toEqual({ hit: true, value: "second" });
        expect(await stores[1].get("retained", "0")).toEqual({ hit: true, value: 0 });
        expect(await connections[0].getRepository(AuthStateEntryEntity).count()).toBe(1003);
    }, 30000);
    it("preserves outstanding state, consumed state and limits after closing every connection", async () => {
        await stores[0].set("ticket", "outstanding", { provider: "local" });
        await stores[0].set("ticket", "consumed", true); await stores[0].consume("ticket", "consumed");
        await stores[0].increment("rate", "persisted", 60);
        for (const db of connections) await db.close();
        connections = [await open()]; stores = [new DatabaseAuthStateService(connections[0])];
        expect(await stores[0].get("ticket", "outstanding")).toEqual({ hit: true, value: { provider: "local" } });
        expect(await stores[0].consume("ticket", "consumed")).toEqual({ hit: false });
        expect(await stores[0].increment("rate", "persisted", 60)).toBe(2);
    });
    it("matches the migrated schema and fails closed on an unavailable table without exposing payload", async () => {
        expect((await connections[0].driver.createSchemaBuilder().log()).upQueries).toEqual([]);
        const sentinel = "synthetic-auth-payload-must-stay-private";
        await connections[0].query("DROP TABLE op_auth_state");
        for (const operation of [() => stores[0].get("ticket", "one"), () => stores[0].has("ticket", "one"), () => stores[0].set("ticket", "one", sentinel), () => stores[0].consume("ticket", "one"), () => stores[0].increment("rate", "one", 60), () => stores[0].delete("ticket", "one"), () => stores[0].requireHealthy()]) {
            await expect(operation()).rejects.toThrow("Authentication state database operation failed");
        }
        expect(await stores[0].healthCheck()).toBe("degraded");
    });
    it("defaults production to memory cache and database auth without any Redis variables", async () => {
        const previous = { ...process.env };
        try {
            process.env.NODE_ENV = "production"; delete process.env.CACHE_PROVIDER; delete process.env.AUTH_STATE_PROVIDER;
            for (const key of Object.keys(process.env)) if (key.startsWith("REDIS_")) delete process.env[key];
            const state = createAtomicCacheServiceFromEnv(connections[0]);
            expect(state).toBeInstanceOf(DatabaseAuthStateService);
            await state.set("default", "key", "saved"); expect(await state.consume("default", "key")).toEqual({ hit: true, value: "saved" });
            const cache = createCacheServiceFromEnv(); await cache.set("cache", "key", true); expect(await cache.has("cache", "key")).toBe(true);
            process.env.CACHE_PROVIDER = "redis"; expect(createAtomicCacheServiceFromEnv(connections[0])).toBeInstanceOf(DatabaseAuthStateService);
            process.env.AUTH_STATE_PROVIDER = "memory"; expect(() => createAtomicCacheServiceFromEnv(connections[0])).toThrow("Unsupported AUTH_STATE_PROVIDER");
        } finally { for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]; Object.assign(process.env, previous); }
    });
});
