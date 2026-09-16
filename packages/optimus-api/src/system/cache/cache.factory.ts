import { CacheFactory, ICacheService } from "@optimus/cache-contract";
// 副作用 import：让 RedisCacheService 在启动时把自己注册进
// CacheProviderRegistry("redis")。不引用具体导出，只要模块被加载即可。
import "@optimus/cache-redis";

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
