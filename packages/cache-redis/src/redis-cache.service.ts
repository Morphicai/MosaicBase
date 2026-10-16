import { Redis, RedisOptions } from "ioredis";
import {
    ICacheService,
    CacheValue,
    CacheGetResult,
    CacheTtlResult,
    CacheSetOptions,
    CacheBatchEntry,
    CacheHealthStatus,
    buildCacheKey,
    CacheSerializationError,
    CacheProviderRegistry,
} from "@mosaic-base/cache-contract";
import { IAtomicCacheService } from "@mosaic-base/cache-contract";

export interface RedisCacheConfig {
    /** ioredis 连接参数，或已构造好的 ioredis 实例（便于测试注入 mock） */
    connection: RedisOptions | Redis;
    defaultTtlSeconds?: number;
    /** 重连尝试间隔（秒），对应环境变量 CACHE_REDIS_RECONNECT_INTERVAL_SECONDS（Requirement 7.4） */
    reconnectIntervalSeconds?: number;
}

const DEFAULT_TTL_SECONDS = 300;
const DEFAULT_RECONNECT_INTERVAL_SECONDS = 5;

function readEnvInt(name: string, fallback: number): number {
    const raw = process.env[name];
    if (raw === undefined) return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * 区分"已构造好的客户端实例"与"待构造的连接参数"。
 *
 * 不用 `instanceof Redis` 或 `.status`——测试用的 `ioredis-mock`/自定义
 * 伪连接对象都不是真正的 ioredis `Redis` 实例，`.status` 在 ioredis-mock
 * 上也始终是 `undefined`。用"是否已经是一个具备 get/set 方法的客户端"
 * 做结构判定：任何 RedisOptions 配置对象都不会天然长出这两个方法。
 */
function isRedisInstance(connection: RedisOptions | Redis): connection is Redis {
    const candidate = connection as Partial<Redis>;
    return typeof candidate.get === "function" && typeof candidate.set === "function";
}

/**
 * 可插拔实现：委托给 ioredis 客户端。
 * 通过与第三方实现相同的 register() 路径注册自己（Requirement 9.4）。
 *
 * 运行期连接失败的处理原则（Requirement 7.2、7.3）：所有读写操作各自
 * try/catch，连接不可用时读操作返回未命中、写操作静默视为失败，绝不向
 * 调用方抛出未处理异常；`healthCheck()` 如实反映 ioredis 当前的连接状态。
 *
 * 注意：这与 Cache_Factory 的"构造失败降级"（Requirement 7.1）是不同的
 * 失败模式——ioredis 的连接建立本身是异步的，`new Redis(options)` 不会
 * 因为网络不可达而同步抛出，因此 7.1 描述的"注册但构造时抛异常"这类
 * Factory 层通用机制已由任务 5.6 用一个会同步抛错的测试 Provider 验证过，
 * 不要求 RedisCacheService 在网络故障时伪造一次同步抛出。
 */
export class RedisCacheService implements IAtomicCacheService {
    private readonly client: Redis;
    private readonly defaultTtlSeconds: number;

    constructor(config: RedisCacheConfig) {
        this.defaultTtlSeconds =
            config.defaultTtlSeconds ?? readEnvInt("CACHE_DEFAULT_TTL_SECONDS", DEFAULT_TTL_SECONDS);

        if (isRedisInstance(config.connection)) {
            this.client = config.connection;
        } else {
            const reconnectIntervalMs =
                (config.reconnectIntervalSeconds ??
                    readEnvInt("CACHE_REDIS_RECONNECT_INTERVAL_SECONDS", DEFAULT_RECONNECT_INTERVAL_SECONDS)) * 1000;
            this.client = new Redis({
                ...config.connection,
                retryStrategy: () => reconnectIntervalMs,
            });
        }

        // ioredis 对未监听的 'error' 事件默认会让进程崩溃；这里统一吞掉，
        // 连接状态的对外表达完全收敛到 healthCheck()。
        this.client.on("error", () => {});
    }

    async set(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<void> {
        let serialized: string | undefined;
        try {
            serialized = JSON.stringify(value);
        } catch (cause) {
            throw new CacheSerializationError(namespace, key, cause);
        }
        if (serialized === undefined) {
            throw new CacheSerializationError(namespace, key, new Error("value is undefined"));
        }

        const ttlSeconds = options?.ttlSeconds ?? this.defaultTtlSeconds;
        const storeKey = buildCacheKey(namespace, key);
        try {
            await this.client.set(storeKey, serialized, "EX", ttlSeconds);
        } catch {
            // Requirement 7.2：连接不可用时静默视为写入失败，不抛异常
        }
    }

    async setMany(entries: CacheBatchEntry[]): Promise<void> {
        for (const entry of entries) {
            await this.set(entry.namespace, entry.key, entry.value, entry.options);
        }
    }

    async get<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>> {
        const storeKey = buildCacheKey(namespace, key);
        try {
            const raw = await this.client.get(storeKey);
            if (raw === null) {
                return { hit: false };
            }
            return { hit: true, value: JSON.parse(raw) as T };
        } catch {
            // Requirement 7.2：连接不可用时视为未命中，不抛异常
            return { hit: false };
        }
    }

    async has(namespace: string, key: string): Promise<boolean> {
        const storeKey = buildCacheKey(namespace, key);
        try {
            return (await this.client.exists(storeKey)) === 1;
        } catch {
            return false;
        }
    }

    async delete(namespace: string, key: string): Promise<void> {
        const storeKey = buildCacheKey(namespace, key);
        try {
            await this.client.del(storeKey);
        } catch {
            // 同 set()：连接不可用时静默失败
        }
    }

    async ttl(namespace: string, key: string): Promise<CacheTtlResult> {
        const storeKey = buildCacheKey(namespace, key);
        try {
            const remainingMs = await this.client.pttl(storeKey);
            if (remainingMs === -2) {
                return { exists: false };
            }
            if (remainingMs === -1) {
                // 键存在但没有过期时间——本服务的 set() 恒会带 TTL，真实出现
                // 只可能是外部直接写入；按"存在"处理，退化为一个占位上限值。
                return { exists: true, remainingSeconds: Number.MAX_SAFE_INTEGER };
            }
            return { exists: true, remainingSeconds: Math.ceil(remainingMs / 1000) };
        } catch {
            return { exists: false };
        }
    }

    async healthCheck(): Promise<CacheHealthStatus> {
        return this.client.status === "ready" ? "healthy" : "degraded";
    }

    async requireHealthy(): Promise<void> {
        try {
            await this.client.ping();
        } catch (error) {
            throw new Error(`Redis cache is unavailable: ${(error as Error).message}`);
        }
    }

    async setIfAbsent(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<boolean> {
        const serialized = this.serialize(namespace, key, value);
        const ttlSeconds = options?.ttlSeconds ?? this.defaultTtlSeconds;
        const result = await this.client.set(buildCacheKey(namespace, key), serialized, "EX", ttlSeconds, "NX");
        return result === "OK";
    }

    async consume<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>> {
        const raw = await this.client.eval(
            "local value = redis.call('GET', KEYS[1]); if value then redis.call('DEL', KEYS[1]); end; return value;",
            1,
            buildCacheKey(namespace, key),
        ) as string | null;
        if (raw === null) return { hit: false };
        return { hit: true, value: JSON.parse(raw) as T };
    }

    async increment(namespace: string, key: string, windowSeconds: number): Promise<number> {
        const storeKey = buildCacheKey(namespace, key);
        const count = await this.client.incr(storeKey);
        if (count === 1) await this.client.expire(storeKey, Math.max(1, windowSeconds));
        return count;
    }

    private serialize(namespace: string, key: string, value: CacheValue): string {
        try {
            const serialized = JSON.stringify(value);
            if (serialized === undefined) throw new Error("value is undefined");
            return serialized;
        } catch (cause) {
            throw new CacheSerializationError(namespace, key, cause);
        }
    }
}

CacheProviderRegistry.register("redis", (config?: unknown) => new RedisCacheService(config as RedisCacheConfig));
