import {
    ICacheService,
    CacheValue,
    CacheGetResult,
    CacheTtlResult,
    CacheSetOptions,
    CacheBatchEntry,
    CacheHealthStatus,
} from "../interfaces/cache-service.interface";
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
export class MemoryCacheService implements ICacheService {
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
        let serialized: string | undefined;
        try {
            serialized = JSON.stringify(value);
        } catch (cause) {
            throw new CacheSerializationError(namespace, key, cause);
        }
        if (serialized === undefined) {
            // JSON.stringify 对 undefined 不抛异常而是返回 undefined 本身——
            // 这同样属于"不可 JSON 序列化"，必须显式拒绝而不是静默存入垃圾值
            // （Requirement 8.2）。
            throw new CacheSerializationError(namespace, key, new Error("value is undefined"));
        }

        const ttlSeconds = options?.ttlSeconds ?? this.defaultTtlSeconds;
        const storeKey = buildCacheKey(namespace, key);
        this.store.delete(storeKey);
        this.store.set(storeKey, {
            serialized,
            expiresAt: Date.now() + ttlSeconds * 1000,
        });
        this.evictIfNeeded();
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
