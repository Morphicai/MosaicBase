import { CacheFactory, IAtomicCacheService, ICacheService, isAtomicCacheService } from "@mosaic-base/cache-contract";
import { ConfigurationException } from "@mosaic-base/cache-contract";
// 副作用 import：让 RedisCacheService 在启动时把自己注册进
// CacheProviderRegistry("redis")。不引用具体导出，只要模块被加载即可。
import "@mosaic-base/cache-redis";

function readEnvInt(name: string, fallback: number): number {
    const raw = process.env[name];
    if (raw === undefined) return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * 从环境变量组装 `CacheFactory` 并创建 `ICacheService` 实例。
 *
 * 独立成一个函数（不写在 `@Module()` 的 `useFactory` 里），是为了能在不起
 * NestJS DI 容器的情况下直接单测这段"读环境变量 → 组装 providerConfig"的
 * 逻辑——本仓库对 Guard/Controller 一贯的测试方式是直接 `new` 出来验证，
 * 不为了测一段纯逻辑去编译一整棵 TestingModule（这棵树现在因为
 * `AuthModule`/`ServiceOpsModule` 变得很重，编译整棵树需要
 * `ConfigModule.forRoot({ isGlobal: true })` 这类只有真实 `AppModule`
 * 才提供的上下文）。
 */
export function createCacheServiceFromEnv(): ICacheService {
    const provider = process.env.CACHE_PROVIDER;
    const providerConfig =
        provider === "redis"
            ? {
                  connection: {
                      host: process.env.REDIS_HOST || "localhost",
                      port: readEnvInt("REDIS_PORT", 6379),
                      password: process.env.REDIS_PASSWORD || undefined,
                      db: readEnvInt("REDIS_DB", 0),
                  },
              }
            : undefined;
    return new CacheFactory({ provider, providerConfig }).create();
}

/**
 * Auth 专用装配：复用当前 CACHE_PROVIDER，但要求实现原子状态能力，且不允许
 * CacheFactory 的普通 memory fallback 把安全状态悄悄降级。开发环境可用 memory
 * 做单进程测试；生产必须显式配置一个支持原子能力的 provider（当前为 redis）。
 */
export function createAtomicCacheServiceFromEnv(): IAtomicCacheService {
    const provider = process.env.CACHE_PROVIDER;
    if (process.env.NODE_ENV === "production" && (!provider || provider === "memory")) {
        throw new ConfigurationException("Auth state requires an atomic CACHE_PROVIDER in production");
    }
    const providerConfig = provider === "redis" ? {
        connection: {
            host: process.env.REDIS_HOST || "localhost",
            port: readEnvInt("REDIS_PORT", 6379),
            password: process.env.REDIS_PASSWORD || undefined,
            db: readEnvInt("REDIS_DB", 1),
        },
    } : undefined;
    const service = new CacheFactory({ provider, providerConfig, fallbackOnConstructionError: false }).create();
    if (!isAtomicCacheService(service)) {
        throw new ConfigurationException(`Cache provider "${provider || "memory"}" lacks atomic Auth state capabilities`);
    }
    return service;
}
