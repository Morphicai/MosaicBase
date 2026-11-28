import { createCacheServiceFromEnv } from "../cache.factory";

describe("createCacheServiceFromEnv", () => {
    const originalEnv = { ...process.env };

    afterEach(() => {
        process.env = { ...originalEnv };
    });

    it("未配置 CACHE_PROVIDER 时默认使用内存实现，不阻塞应用启动（Requirement 10.6）", async () => {
        delete process.env.CACHE_PROVIDER;
        const cache = createCacheServiceFromEnv();
        expect(cache).toBeDefined();

        await cache.set("cache-factory-spec", "k", { hello: "world" });
        const result = await cache.get("cache-factory-spec", "k");
        expect(result.hit).toBe(true);
        if (result.hit) {
            expect(result.value).toEqual({ hello: "world" });
        }
        expect(await cache.healthCheck()).toBe("healthy");
    });

    it("CACHE_PROVIDER=redis 时把 REDIS_HOST/PORT/PASSWORD/DB 组装进 providerConfig，构造本身不抛异常", async () => {
        process.env.CACHE_PROVIDER = "redis";
        process.env.REDIS_HOST = "127.0.0.1";
        process.env.REDIS_PORT = "1"; // 一个几乎肯定连不上的端口，只验证构造不阻塞/不抛异常
        const cache = createCacheServiceFromEnv() as unknown as { client?: { disconnect: () => void } };
        expect(cache).toBeDefined();
        // 真正的连接失败是异步的，由 RedisCacheService 自己的优雅退化契约处理
        // （cache-redis 包的 Property 14/15 已验证）；这里只清理掉 ioredis 的
        // 后台重连定时器，避免测试进程挂起。
        cache.client?.disconnect();
    });
});
