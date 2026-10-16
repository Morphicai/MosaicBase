import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import RedisMock from "ioredis-mock";
import { Redis } from "ioredis";
import {
    runCacheServiceContractSuite,
    assertJsonEquivalent,
} from "@mosaic-base/cache-contract/dist/__tests__/cache-service-contract.suite";
import { RedisCacheService, RedisCacheConfig } from "../redis-cache.service";
import { FakeRedisConnection } from "./fake-redis-connection";

// ioredis-mock 按 `host:port/db` 共享同一份内存数据（模拟"同一台 Redis
// 服务器"）。共享契约套件每次迭代都要一个全新、互不干扰的实例，因此这里
// 给每次调用分配一个独一无二的 host，天然获得隔离的 keyspace。
let isolationCounter = 0;
function createIsolatedMockClient(): Redis {
    return new RedisMock({ host: `contract-suite-${isolationCounter++}` }) as unknown as Redis;
}

function createRedisService(config?: unknown): RedisCacheService {
    const overrides = (config ?? {}) as Partial<RedisCacheConfig>;
    return new RedisCacheService({
        connection: createIsolatedMockClient(),
        defaultTtlSeconds: overrides.defaultTtlSeconds,
        reconnectIntervalSeconds: overrides.reconnectIntervalSeconds,
    });
}

// Requirement 5.2：Redis 实现与 Memory 实现遵循相同的 ICacheService 接口契约
// ——复用任务 4.2 的共享套件（Property 1-9、16），换 RedisCacheService 跑一遍。
runCacheServiceContractSuite("RedisCacheService", createRedisService);

test("Feature: cache-provider-abstraction, Property 11: 跨实例可见性（Redis）", async () => {
    let sharedCounter = 0;
    await fc.assert(
        fc.asyncProperty(fc.string(), fc.string(), fc.jsonValue(), async (namespace, key, value) => {
            const host = `shared-${sharedCounter++}`;
            const writer = new RedisCacheService({ connection: new RedisMock({ host }) as unknown as Redis });
            const reader = new RedisCacheService({ connection: new RedisMock({ host }) as unknown as Redis });

            await writer.set(namespace, key, value);
            const result = await reader.get(namespace, key);
            assert.equal(result.hit, true);
            if (result.hit) {
                assertJsonEquivalent(result.value, value);
            }
        }),
        { numRuns: 100 },
    );
});

test("Feature: cache-provider-abstraction, Property 14: 连接不可用时读写优雅退化", async () => {
    await fc.assert(
        fc.asyncProperty(fc.string(), fc.string(), fc.jsonValue(), async (namespace, key, value) => {
            const fake = new FakeRedisConnection();
            const service = new RedisCacheService({ connection: fake as unknown as Redis });
            fake.setUnavailable();

            await assert.doesNotReject(() => service.set(namespace, key, value));
            const getResult = await service.get(namespace, key);
            assert.equal(getResult.hit, false);
            const hasResult = await service.has(namespace, key);
            assert.equal(hasResult, false);
            await assert.doesNotReject(() => service.delete(namespace, key));
            const ttlResult = await service.ttl(namespace, key);
            assert.equal(ttlResult.exists, false);
        }),
        { numRuns: 100 },
    );
});

test("Feature: cache-provider-abstraction, Property 15: 健康状态准确反映连接状态并可恢复", async () => {
    await fc.assert(
        fc.asyncProperty(fc.array(fc.boolean(), { minLength: 1, maxLength: 20 }), async (toggles) => {
            const fake = new FakeRedisConnection();
            const service = new RedisCacheService({ connection: fake as unknown as Redis });
            for (const available of toggles) {
                if (available) {
                    fake.setAvailable();
                } else {
                    fake.setUnavailable();
                }
                assert.equal(await service.healthCheck(), available ? "healthy" : "degraded");
            }
        }),
        { numRuns: 100 },
    );
});

test("Requirement 7.4: 按配置的固定间隔尝试重新建立连接", () => {
    const service = new RedisCacheService({
        connection: { host: "127.0.0.1", port: 16379, lazyConnect: true },
        reconnectIntervalSeconds: 7,
    });
    const client = (service as unknown as { client: Redis }).client;
    try {
        assert.equal(typeof client.options.retryStrategy, "function");
        assert.equal(client.options.retryStrategy?.(1), 7000);
        assert.equal(client.options.retryStrategy?.(50), 7000);
    } finally {
        client.disconnect();
    }
});
