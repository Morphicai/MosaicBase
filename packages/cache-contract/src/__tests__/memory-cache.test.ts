import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { MemoryCacheService, MemoryCacheConfig } from "../providers/memory-cache.service";
import { runCacheServiceContractSuite } from "./cache-service-contract.suite";

// Property 1-9, 16 —— 与实现无关的通用行为，用 MemoryCacheService 跑一遍
// （Requirement 5.2 的另一半验证由后续 Spec 的 Redis 实现复用同一套件完成）。
runCacheServiceContractSuite(
    "MemoryCacheService",
    (config) => new MemoryCacheService(config as MemoryCacheConfig | undefined),
);

test("Feature: cache-provider-abstraction, Property 10: LRU 淘汰不变量", async () => {
    const scenario = fc.integer({ min: 1, max: 10 }).chain((n) => {
        const poolSize = n + 5;
        return fc.record({
            n: fc.constant(n),
            poolSize: fc.constant(poolSize),
            ops: fc.array(
                fc.record({
                    type: fc.constantFrom<"set" | "get">("set", "get"),
                    keyIndex: fc.integer({ min: 0, max: poolSize - 1 }),
                }),
                { minLength: n + 1, maxLength: 60 },
            ),
        });
    });

    await fc.assert(
        fc.asyncProperty(scenario, async ({ n, poolSize, ops }) => {
            const namespace = "lru";
            const service = new MemoryCacheService({ maxEntries: n, defaultTtlSeconds: 3600 });

            // 与生产实现相同规则的参照模型：仅 set() 触发淘汰，set()/命中的 get()
            // 都会把该键移动到"最近使用"位置。
            const modelOrder: number[] = [];
            const modelPresent = new Set<number>();

            for (const op of ops) {
                if (op.type === "set") {
                    await service.set(namespace, String(op.keyIndex), op.keyIndex);
                    const idx = modelOrder.indexOf(op.keyIndex);
                    if (idx !== -1) modelOrder.splice(idx, 1);
                    modelOrder.push(op.keyIndex);
                    modelPresent.add(op.keyIndex);
                    if (modelPresent.size > n) {
                        const evicted = modelOrder.shift();
                        if (evicted !== undefined) modelPresent.delete(evicted);
                    }
                } else {
                    const result = await service.get(namespace, String(op.keyIndex));
                    const expectedHit = modelPresent.has(op.keyIndex);
                    assert.equal(result.hit, expectedHit);
                    if (expectedHit) {
                        const idx = modelOrder.indexOf(op.keyIndex);
                        if (idx !== -1) modelOrder.splice(idx, 1);
                        modelOrder.push(op.keyIndex);
                    }
                }
            }

            let survivorCount = 0;
            for (let i = 0; i < poolSize; i++) {
                const expectedHit = modelPresent.has(i);
                const actual = await service.has(namespace, String(i));
                assert.equal(actual, expectedHit);
                if (actual) survivorCount++;
            }
            assert.ok(survivorCount <= n);
        }),
        { numRuns: 100 },
    );
});

test("Requirement 4.2: CACHE_MEMORY_MAX_ENTRIES 未配置时应用平台默认值", async () => {
    delete process.env.CACHE_MEMORY_MAX_ENTRIES;
    const service = new MemoryCacheService();
    for (let i = 0; i < 1001; i++) {
        await service.set("ns", String(i), i);
    }
    assert.equal(await service.has("ns", "0"), false, "默认容量为 1000，第 0 条应已被淘汰");
    assert.equal(await service.has("ns", "1000"), true);
});

test("Requirement 4.4: 新建实例模拟进程重启后状态清空", async () => {
    const service1 = new MemoryCacheService();
    await service1.set("ns", "k", "v");
    const service2 = new MemoryCacheService();
    const result = await service2.get("ns", "k");
    assert.equal(result.hit, false);
});
