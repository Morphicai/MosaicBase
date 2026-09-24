import { CacheGetResult, CacheSetOptions, CacheValue, ICacheService } from "./cache-service.interface";

/**
 * 需要原子语义的状态缓存能力。
 *
 * 普通 `ICacheService` 对网络失败可按 cache miss/静默写失败退化；认证事务、
 * OTP、撤销和限流不能接受这种语义，因此单独扩展契约，Auth 只依赖本接口。
 */
export interface IAtomicCacheService extends ICacheService {
    setIfAbsent(namespace: string, key: string, value: CacheValue, options?: CacheSetOptions): Promise<boolean>;
    consume<T = CacheValue>(namespace: string, key: string): Promise<CacheGetResult<T>>;
    increment(namespace: string, key: string, windowSeconds: number): Promise<number>;
    /** 后端不可用时必须抛错，不能回退成 memory 或 cache miss。 */
    requireHealthy(): Promise<void>;
}

export function isAtomicCacheService(value: ICacheService): value is IAtomicCacheService {
    const candidate = value as Partial<IAtomicCacheService>;
    return typeof candidate.setIfAbsent === "function" &&
        typeof candidate.consume === "function" &&
        typeof candidate.increment === "function" &&
        typeof candidate.requireHealthy === "function";
}
