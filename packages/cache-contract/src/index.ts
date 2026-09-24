export {
    CacheValue,
    CacheGetResult,
    CacheTtlResult,
    CacheSetOptions,
    CacheBatchEntry,
    CacheHealthStatus,
    ICacheService,
} from "./interfaces/cache-service.interface";
export { IAtomicCacheService, isAtomicCacheService } from "./interfaces/atomic-cache-service.interface";

export { buildCacheKey } from "./key";

export { ConfigurationException, CacheSerializationError } from "./errors";

export { CacheServiceFactory, CacheProviderRegistry } from "./registry/cache-provider-registry";

export { MemoryCacheConfig, MemoryCacheService } from "./providers/memory-cache.service";

export { CacheFactoryConfig, CacheFactory } from "./factory/cache-factory";
