import { CacheFactory, IAtomicCacheService, ICacheService, isAtomicCacheService } from "@mosaic-base/cache-contract";
import { ConfigurationException } from "@mosaic-base/cache-contract";
// 副作用 import：让 RedisCacheService 在启动时把自己注册进
// CacheProviderRegistry("redis")。不引用具体导出，只要模块被加载即可。
import "@mosaic-base/cache-redis";
import { Connection } from "typeorm";
import { DatabaseAuthStateService } from "./database-auth-state.service";

function readEnvInt(name: string, fallback: number, minimum = 1): number {
    const raw = process.env[name];
    if (raw === undefined) return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback;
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
    const provider = process.env.CACHE_PROVIDER || "memory";
    const providerConfig =
        provider === "redis"
            ? {
                  connection: {
                      host: process.env.REDIS_HOST || "localhost",
                      port: readEnvInt("REDIS_PORT", 6379),
                      password: process.env.REDIS_PASSWORD || undefined,
                      db: readEnvInt("REDIS_DB", 0, 0),
                  },
              }
            : undefined;
    return new CacheFactory({ provider, providerConfig }).create();
}

/**
 * Auth uses persistent database state by default, independently of ordinary cache.
 * An explicitly selected Redis backend must propagate every state-operation failure.
 */
export function createAtomicCacheServiceFromEnv(connection: Connection): IAtomicCacheService {
    const provider = process.env.AUTH_STATE_PROVIDER || "database";
    if (provider === "database") return new DatabaseAuthStateService(connection);
    if (provider !== "redis") throw new ConfigurationException("Unsupported AUTH_STATE_PROVIDER; expected database or redis");
    const providerConfig = {
        strictErrors: true,
        connection: {
            host: process.env.REDIS_HOST || "localhost",
            port: readEnvInt("REDIS_PORT", 6379),
            password: process.env.REDIS_PASSWORD || undefined,
            db: readEnvInt("REDIS_DB", 1, 0),
        },
    };
    const service = new CacheFactory({ provider, providerConfig, fallbackOnConstructionError: false }).create();
    if (!isAtomicCacheService(service)) {
        throw new ConfigurationException("Selected authentication state provider lacks atomic capabilities");
    }
    return service;
}
