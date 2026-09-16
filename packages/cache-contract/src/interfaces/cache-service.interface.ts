/** 缓存值：任意可 JSON 序列化的数据 */
export type CacheValue = unknown;

/** get() 的返回结果：区分"命中"与"未命中"，不用 null/undefined 隐式表达 */
export type CacheGetResult<T = CacheValue> = { hit: true; value: T } | { hit: false };

/** ttl() 的返回结果：区分"存在且有剩余秒数"与"键不存在" */
export type CacheTtlResult = { exists: true; remainingSeconds: number } | { exists: false };

/** 一次写入操作的选项 */
export interface CacheSetOptions {
    /** 存活秒数；未指定时使用平台默认 TTL（Requirement 2.2） */
    ttlSeconds?: number;
}

/** 批量写入的单条记录 */
export interface CacheBatchEntry {
    namespace: string;
    key: string;
    value: CacheValue;
    options?: CacheSetOptions;
}

export type CacheHealthStatus = "healthy" | "degraded";

/**
 * 统一缓存服务接口。业务代码只依赖此接口，不感知背后是
 * Memory_Cache_Service 还是 Redis_Cache_Service。
 *
 * 所有实现（内置或第三方）必须满足 `__tests__/cache-service-contract.suite.ts`
 * 导出的共享契约测试套件，而不仅仅是类型签名一致。
 */
export interface ICacheService {
    /**
     * 写入一条 Cache_Entry。
     * @param namespace 调用方命名空间，与 key 组合成最终存储键（Requirement 3.1）
     * @param key 业务键
     * @param value 可 JSON 序列化的值
     * @param options 写入选项（TTL）
     * @throws {CacheSerializationError} 当 value 不可 JSON 序列化时（Requirement 8.2）
     */
    set(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<void>;

    /**
     * 批量写入，等价于对每条记录调用一次 set()（Requirement 1.6）。
     */
    setMany(entries: CacheBatchEntry[]): Promise<void>;

    /**
     * 读取一条 Cache_Entry。键不存在或已过期时返回 { hit: false }，
     * 不抛出异常（Requirement 1.3）。
     */
    get<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>>;

    /**
     * 判断键当前是否存在且未过期（Requirement 1.5）。
     * 语义上必须与 get() 的 hit 字段保持一致。
     */
    has(namespace: string, key: string): Promise<boolean>;

    /**
     * 删除一条 Cache_Entry（Requirement 1.4）。删除不存在的键不报错。
     */
    delete(namespace: string, key: string): Promise<void>;

    /**
     * 查询键的剩余存活秒数（Requirement 2.3）。
     */
    ttl(namespace: string, key: string): Promise<CacheTtlResult>;

    /**
     * 健康检查（Requirement 7.3）。Memory_Cache_Service 恒返回 "healthy"；
     * Redis_Cache_Service 反映当前连接状态。
     */
    healthCheck(): Promise<CacheHealthStatus>;
}
