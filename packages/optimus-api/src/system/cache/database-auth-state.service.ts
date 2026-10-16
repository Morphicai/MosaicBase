import { createHash, randomUUID } from "crypto";
import { Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Connection, MoreThan, Repository } from "typeorm";
import { buildCacheKey, CacheBatchEntry, CacheGetResult, CacheSerializationError, CacheSetOptions, CacheTtlResult, CacheValue, IAtomicCacheService } from "@mosaic-base/cache-contract";
import { AuthStateEntryEntity } from "./auth-state-entry.entity";

const MAX_ATTEMPTS = 128;

/** Conditional writes provide cross-connection atomicity without process locks. */
export class DatabaseAuthStateService implements IAtomicCacheService, OnModuleInit, OnModuleDestroy {
    private readonly entries: Repository<AuthStateEntryEntity>;
    private timer?: ReturnType<typeof setInterval>;
    private readonly logger = new Logger(DatabaseAuthStateService.name);
    constructor(connection: Connection) { this.entries = connection.getRepository(AuthStateEntryEntity); }

    async onModuleInit(): Promise<void> {
        await this.requireHealthy();
        this.timer = setInterval(() => { void this.purgeExpired().catch(() => this.logger.warn("Authentication state cleanup failed")); }, 60000);
        this.timer.unref();
    }
    onModuleDestroy(): void { if (this.timer) clearInterval(this.timer); }

    async set(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<void> {
        const next = this.entry(namespace, key, value, options);
        return this.perform(async () => {
            for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
                const row = await this.entries.findOne(next.id);
                if (!row) { if (await this.insert(next)) return; }
                else if ((await this.entries.update({ id: row.id, revision: row.revision }, next)).affected === 1) return;
            }
            throw new Error("Authentication state contention");
        });
    }
    async setMany(entries: CacheBatchEntry[]): Promise<void> {
        for (const entry of entries) await this.set(entry.namespace, entry.key, entry.value, entry.options);
    }
    async get<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>> {
        return this.perform(async () => {
            const row = await this.entries.findOne({ where: { id: this.id(namespace, key), expiresAt: MoreThan(Date.now()) } });
            return row ? { hit: true, value: JSON.parse(row.payload) as T } : { hit: false };
        });
    }
    async has(namespace: string, key: string): Promise<boolean> { return (await this.get(namespace, key)).hit; }
    async delete(namespace: string, key: string): Promise<void> {
        await this.perform(async () => { await this.entries.delete(this.id(namespace, key)); });
    }
    async ttl(namespace: string, key: string): Promise<CacheTtlResult> {
        return this.perform(async () => {
            const row = await this.entries.findOne(this.id(namespace, key)), remaining = Number(row?.expiresAt) - Date.now();
            return remaining > 0 ? { exists: true, remainingSeconds: Math.ceil(remaining / 1000) } : { exists: false };
        });
    }
    async setIfAbsent(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<boolean> {
        const now = Date.now(), next = this.entry(namespace, key, value, options, now);
        return this.perform(async () => {
            const result = await this.entries.createQueryBuilder().update().set(next)
                .where("id = :id AND expires_at <= :now", { id: next.id, now }).execute();
            return result.affected === 1 || this.insert(next);
        });
    }
    async consume<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>> {
        return this.perform(async () => {
            const id = this.id(namespace, key);
            for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
                const row = await this.entries.findOne(id);
                if (!row || Number(row.expiresAt) <= Date.now()) return { hit: false };
                const result = await this.entries.createQueryBuilder().delete()
                    .where("id = :id AND revision = :revision AND expires_at > :now", { id, revision: row.revision, now: Date.now() }).execute();
                if (result.affected === 1) return { hit: true, value: JSON.parse(row.payload) as T };
            }
            throw new Error("Authentication state contention");
        });
    }
    async increment(namespace: string, key: string, windowSeconds: number): Promise<number> {
        const fresh = this.entry(namespace, key, 1, { ttlSeconds: windowSeconds });
        return this.perform(async () => {
            for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
                const row = await this.entries.findOne(fresh.id);
                if (!row) { if (await this.insert(fresh)) return 1; continue; }
                const active = Number(row.expiresAt) > Date.now(), count = active ? Number(JSON.parse(row.payload)) + 1 : 1;
                if (!Number.isSafeInteger(count) || count < 1) throw new Error("Invalid authentication counter");
                const next = { payload: JSON.stringify(count), revision: randomUUID(), expiresAt: active ? Number(row.expiresAt) : this.expiry(windowSeconds) };
                if ((await this.entries.update({ id: row.id, revision: row.revision }, next)).affected === 1) return count;
            }
            throw new Error("Authentication state contention");
        });
    }
    async requireHealthy(): Promise<void> {
        await this.perform(async () => { await this.entries.createQueryBuilder("state").select("state.id").take(1).getRawMany(); });
    }
    async healthCheck(): Promise<"healthy" | "degraded"> {
        try { await this.requireHealthy(); return "healthy"; } catch { return "degraded"; }
    }
    async purgeExpired(): Promise<void> {
        await this.perform(async () => {
            const now = Date.now();
            const rows = await this.entries.createQueryBuilder("state").select("state.id").where("state.expires_at <= :now", { now }).take(500).getMany();
            if (rows.length) await this.entries.createQueryBuilder().delete().where("id IN (:...ids) AND expires_at <= :now", { ids: rows.map(row => row.id), now }).execute();
        });
    }
    private id(namespace: string, key: string): string { return createHash("sha256").update(buildCacheKey(namespace, key)).digest("hex"); }
    private expiry(ttlSeconds = 300, now = Date.now()): number {
        const expiry = now + ttlSeconds * 1000;
        if (!Number.isFinite(ttlSeconds) || ttlSeconds < 0 || !Number.isSafeInteger(expiry)) throw new Error("Invalid authentication state TTL");
        return expiry;
    }
    private entry(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions, now = Date.now()): AuthStateEntryEntity {
        let payload: string;
        try { payload = JSON.stringify(value); if (payload === undefined) throw new Error("Value is not serializable"); }
        catch { throw new CacheSerializationError("auth-state", "redacted", new Error("Value is not serializable")); }
        return { id: this.id(namespace, key), payload, revision: randomUUID(), expiresAt: this.expiry(options?.ttlSeconds, now) };
    }
    private async insert(entry: AuthStateEntryEntity): Promise<boolean> {
        try { await this.entries.insert(entry); return true; }
        catch (error) {
            const code = error?.driverError?.code || error?.code;
            if (["ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY", "23505"].includes(code)) return false;
            throw error;
        }
    }
    private async perform<T>(operation: () => Promise<T>): Promise<T> {
        try { return await operation(); } catch { throw new Error("Authentication state database operation failed"); }
    }
}
