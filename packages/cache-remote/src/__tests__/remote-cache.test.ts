import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CacheSerializationError } from "@mosaic-base/cache-contract";
import { runCacheServiceContractSuite } from "@mosaic-base/cache-contract/dist/__tests__/cache-service-contract.suite";
import { RemoteCacheService } from "../remote-cache.service";
import { FakeCacheApiServer, installMockFetch } from "./fake-cache-api-server";

const server = new FakeCacheApiServer();
let restoreFetch: () => void;

before(() => {
    restoreFetch = installMockFetch(server);
});

after(() => {
    restoreFetch();
});

beforeEach(() => {
    server.available = true;
});

// 每次 createService() 用一个独一无二的 serviceKey，天然获得隔离的存储空间
// （假服务端按 serviceKey 隔离数据，和真实 CacheServiceController 的隔离机制一致）——
// 这样共享契约套件的每次迭代互不干扰，和 cache-redis 包用独立 host 做隔离是同一个思路。
let isolationCounter = 0;
function createRemoteService(config?: unknown): RemoteCacheService {
    const overrides = (config ?? {}) as { defaultTtlSeconds?: number };
    return new RemoteCacheService({
        baseUrl: "http://fake-optimus-api/api",
        serviceKey: `contract-suite-${isolationCounter++}`,
        serviceTokenSecret: "test-master-secret",
        timeoutMs: 2_000,
        defaultTtlSeconds: overrides.defaultTtlSeconds,
    });
}

runCacheServiceContractSuite("RemoteCacheService", createRemoteService);

test("cache requests identify the configured caller and target the platform audience", async () => {
    const original = globalThis.fetch;
    const observed: Array<{ sub: string; aud: string }> = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => {
        const token = (init.headers as Record<string, string>).Authorization.slice(7);
        observed.push(JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")));
        return original(url, init);
    }) as typeof fetch;
    try {
        const service = new RemoteCacheService({ baseUrl: "http://fake-optimus-api/api", serviceKey: "cache-caller", serviceTokenSecret: "test-master-secret" });
        await service.set("identity", "key", "value");
        assert.deepEqual(await service.get("identity", "key"), { hit: true, value: "value" });
        assert.equal(observed.length, 2);
        assert(observed.every(identity => identity.sub === "cache-caller" && identity.aud === "optimus-internal"));
    } finally { globalThis.fetch = original; }
});

test("Requirement 7.2: 网络不可达时读操作返回未命中、写操作静默失败，不抛异常", async () => {
    const service = new RemoteCacheService({
        baseUrl: "http://fake-optimus-api/api",
        serviceKey: "degraded-test",
        serviceTokenSecret: "test-master-secret",
        timeoutMs: 2_000,
    });
    server.available = false;

    await assert.doesNotReject(() => service.set("ns", "k", "v"));
    assert.deepEqual(await service.get("ns", "k"), { hit: false });
    assert.equal(await service.has("ns", "k"), false);
    await assert.doesNotReject(() => service.delete("ns", "k"));
    assert.deepEqual(await service.ttl("ns", "k"), { exists: false });
});

test("Requirement 7.3: healthCheck() 反映网络可达性并可恢复", async () => {
    const service = new RemoteCacheService({
        baseUrl: "http://fake-optimus-api/api",
        serviceKey: "health-test",
        serviceTokenSecret: "test-master-secret",
        timeoutMs: 2_000,
    });

    assert.equal(await service.healthCheck(), "healthy");
    server.available = false;
    assert.equal(await service.healthCheck(), "degraded");
    server.available = true;
    assert.equal(await service.healthCheck(), "healthy");
});

test("Requirement 8.2: 服务端判定值不可序列化（HTTP 400）时抛出 CacheSerializationError，不当成普通网络失败吞掉", async () => {
    const service = new RemoteCacheService({
        baseUrl: "http://fake-optimus-api/api",
        serviceKey: "bad-value-test",
        serviceTokenSecret: "test-master-secret",
        timeoutMs: 2_000,
    });
    const circular: Record<string, unknown> = {};
    circular.self = circular;

    await assert.rejects(
        () => service.set("ns", "k", circular),
        (err: unknown) => err instanceof CacheSerializationError,
    );
});
