import {
    ICacheService,
    CacheValue,
    CacheGetResult,
    CacheTtlResult,
    CacheSetOptions,
    CacheBatchEntry,
    CacheHealthStatus,
} from "../interfaces/cache-service.interface";
import { IAtomicCacheService } from "../interfaces/atomic-cache-service.interface";
import { buildCacheKey } from "../key";
import { CacheSerializationError } from "../errors";
import { CacheProviderRegistry } from "../registry/cache-provider-registry";

export interface MemoryCacheConfig {
    /** 容量上限；对应环境变量 CACHE_MEMORY_MAX_ENTRIES（Requirement 4.2） */
    maxEntries?: number;
    /** 默认 TTL 秒数；对应环境变量 CACHE_DEFAULT_TTL_SECONDS（Requirement 2.2） */
    defaultTtlSeconds?: number;
}

const DEFAULT_MAX_ENTRIES = 1000;
const DEFAULT_TTL_SECONDS = 300;

interface StoredEntry {
    serialized: string;
    expiresAt: number;
}

function readEnvInt(name: string, fallback: number): number {
    const raw = process.env[name];
    if (raw === undefined) return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * 内置默认实现：进程内 LRU + TTL，零外部依赖。
 * 通过与第三方实现相同的 register() 路径注册自己（Requirement 9.3）。
 *
 * LRU 通过 Map 的插入顺序实现：每次写入或读取命中都会把该键删除再重新
 * 插入，使其移动到迭代顺序的末尾；容量超限时淘汰迭代顺序最前（最久未
 * 使用）的键。
 */
export class MemoryCacheService implements IAtomicCacheService {
    private readonly maxEntries: number;
    private readonly defaultTtlSeconds: number;
    private readonly store = new Map<string, StoredEntry>();

    constructor(config?: MemoryCacheConfig) {
        this.maxEntries = Math.max(
            1,
            config?.maxEntries ?? readEnvInt("CACHE_MEMORY_MAX_ENTRIES", DEFAULT_MAX_ENTRIES),
        );
        this.defaultTtlSeconds =
            config?.defaultTtlSeconds ?? readEnvInt("CACHE_DEFAULT_TTL_SECONDS", DEFAULT_TTL_SECONDS);
    }

    async set(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<void> {
        this.writeSerialized(namespace, key, this.serialize(namespace, key, value), options);
    }

    async setMany(entries: CacheBatchEntry[]): Promise<void> {
        for (const entry of entries) {
            await this.set(entry.namespace, entry.key, entry.value, entry.options);
        }
    }

    async get<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>> {
        const storeKey = buildCacheKey(namespace, key);
        const entry = this.store.get(storeKey);
        if (!entry) {
            return { hit: false };
        }
        if (Date.now() >= entry.expiresAt) {
            this.store.delete(storeKey);
            return { hit: false };
        }
        // 命中即视为最近使用，移动到迭代顺序末尾
        this.store.delete(storeKey);
        this.store.set(storeKey, entry);
        return { hit: true, value: JSON.parse(entry.serialized) as T };
    }

    async has(namespace: string, key: string): Promise<boolean> {
        // 复用 get() 而非另写一套过期判断，保证与 get() 的命中语义天然一致
        // （Requirement 1.5，Property 4）。
        const result = await this.get(namespace, key);
        return result.hit;
    }

    async delete(namespace: string, key: string): Promise<void> {
        this.store.delete(buildCacheKey(namespace, key));
    }

    async ttl(namespace: string, key: string): Promise<CacheTtlResult> {
        const storeKey = buildCacheKey(namespace, key);
        const entry = this.store.get(storeKey);
        if (!entry) {
            return { exists: false };
        }
        const remainingMs = entry.expiresAt - Date.now();
        if (remainingMs <= 0) {
            this.store.delete(storeKey);
            return { exists: false };
        }
        return { exists: true, remainingSeconds: Math.ceil(remainingMs / 1000) };
    }

    async healthCheck(): Promise<CacheHealthStatus> {
        return "healthy";
    }

    async requireHealthy(): Promise<void> {
        // 进程内实现没有外部依赖；生产 Auth 配置会在装配层禁止它。
    }

    async setIfAbsent(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<boolean> {
        const storeKey = buildCacheKey(namespace, key);
        const current = this.store.get(storeKey);
        if (current && Date.now() < current.expiresAt) return false;
        if (current) this.store.delete(storeKey);
        this.writeSerialized(namespace, key, this.serialize(namespace, key, value), options);
        return true;
    }

    async consume<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>> {
        const storeKey = buildCacheKey(namespace, key);
        const entry = this.store.get(storeKey);
        if (!entry || Date.now() >= entry.expiresAt) {
            if (entry) this.store.delete(storeKey);
            return { hit: false };
        }
        this.store.delete(storeKey);
        return { hit: true, value: JSON.parse(entry.serialized) as T };
    }

    async increment(namespace: string, key: string, windowSeconds: number): Promise<number> {
        const storeKey = buildCacheKey(namespace, key);
        const entry = this.store.get(storeKey);
        const current = entry && Date.now() < entry.expiresAt ? Number(JSON.parse(entry.serialized)) : 0;
        if (!Number.isFinite(current)) throw new Error("atomic cache counter is not numeric");
        const next = current + 1;
        if (!Number.isFinite(next)) throw new Error("atomic cache counter is not numeric");
        this.writeSerialized(namespace, key, this.serialize(namespace, key, next), { ttlSeconds: windowSeconds });
        return next;
    }

    private serialize(namespace: string, key: string, value: CacheValue): string {
        let serialized: string | undefined;
        try {
            serialized = JSON.stringify(value);
        } catch (cause) {
            throw new CacheSerializationError(namespace, key, cause);
        }
        if (serialized === undefined) {
            throw new CacheSerializationError(namespace, key, new Error("value is undefined"));
        }
        return serialized;
    }

    private writeSerialized(namespace: string, key: string, serialized: string, options?: CacheSetOptions): void {
        const ttlSeconds = options?.ttlSeconds ?? this.defaultTtlSeconds;
        const storeKey = buildCacheKey(namespace, key);
        this.store.delete(storeKey);
        this.store.set(storeKey, { serialized, expiresAt: Date.now() + ttlSeconds * 1000 });
        this.evictIfNeeded();
    }

    private evictIfNeeded(): void {
        while (this.store.size > this.maxEntries) {
            const oldestKey = this.store.keys().next().value;
            if (oldestKey === undefined) {
                break;
            }
            this.store.delete(oldestKey);
        }
    }
}

// 模块加载时自注册，与第三方实现地位对等（Requirement 9.3）。
CacheProviderRegistry.register(
    "memory",
    (config?: unknown) => new MemoryCacheService(config as MemoryCacheConfig | undefined),
);
