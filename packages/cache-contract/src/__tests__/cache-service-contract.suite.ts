/**
 * 参数化的 ICacheService 共享契约测试套件（任务 4.2）。
 *
 * 覆盖 Property 1-9、16——这些性质只依赖 ICacheService 接口本身的行为，
 * 与背后是 Memory 还是 Redis 实现无关。同一套件分别用
 * MemoryCacheService（本任务）与基于 mock 连接的 RedisCacheService
 * （后续 Spec 任务 9.2）各跑一遍，用以验证 Requirement 5.2
 * （"Redis 实现与 Memory 实现遵循相同接口契约"），因此本文件不是
 * `*.test.ts`，不会被 `node --test "dist/__tests__/*.test.js"` 直接
 * 拾取，只作为被 import 的辅助模块存在。
 */
import { test, TestContext } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { ICacheService } from "../interfaces/cache-service.interface";
import { buildCacheKey } from "../key";
import { CacheSerializationError } from "../errors";

/** 偏向命中分隔符/反斜杠等边界字符的字符串生成器，配合普通随机字符串混用 */
const trickyString = fc.oneof(
    fc.string(),
    fc.string({ unit: fc.constantFrom(":", "\\", "a", "b", "1"), minLength: 0, maxLength: 8 }),
);

/**
 * 按"JSON 结构等价"比较，而不是原始引用/严格相等。
 *
 * `fc.jsonValue()` 会生成 `-0`，而 JSON 规范本身无法区分 `-0`/`0`
 * （`JSON.stringify(-0) === "0"`）——Cache_Service 的往返契约是"JSON
 * 序列化意义上的结构等价"（Requirement 8.1），不是"JS 值严格相等"，
 * 所以断言前把两侧都统一做一次 JSON 归一化，而不是要求实现保留
 * JSON 本就无法表达的符号位。
 */
export function assertJsonEquivalent(actual: unknown, expected: unknown): void {
    assert.deepEqual(JSON.parse(JSON.stringify(actual)), JSON.parse(JSON.stringify(expected)));
}

export function runCacheServiceContractSuite(label: string, createService: (config?: unknown) => ICacheService): void {
    test(`[${label}] Feature: cache-provider-abstraction, Property 1: 写入-读取往返一致`, async () => {
        await fc.assert(
            fc.asyncProperty(trickyString, trickyString, fc.jsonValue(), async (namespace, key, value) => {
                const service = createService();
                await service.set(namespace, key, value);
                const result = await service.get(namespace, key);
                assert.equal(result.hit, true);
                if (result.hit) {
                    assertJsonEquivalent(result.value, value);
                }
            }),
            { numRuns: 100 },
        );
    });

    test(`[${label}] Feature: cache-provider-abstraction, Property 2: 未命中不抛异常`, async (t: TestContext) => {
        await fc.assert(
            fc.asyncProperty(trickyString, trickyString, async (namespace, key) => {
                const service = createService();
                const result = await service.get(namespace, key);
                assert.equal(result.hit, false);
            }),
            { numRuns: 100 },
        );

        t.mock.timers.enable({ apis: ["Date"] });
        await fc.assert(
            fc.asyncProperty(
                trickyString,
                trickyString,
                fc.integer({ min: 1, max: 50 }),
                async (namespace, key, ttlSeconds) => {
                    const service = createService();
                    await service.set(namespace, key, "v", { ttlSeconds });
                    t.mock.timers.tick((ttlSeconds + 1) * 1000);
                    const result = await service.get(namespace, key);
                    assert.equal(result.hit, false);
                },
            ),
            { numRuns: 100 },
        );
    });

    test(`[${label}] Feature: cache-provider-abstraction, Property 3: 删除后必然未命中`, async () => {
        await fc.assert(
            fc.asyncProperty(trickyString, trickyString, fc.jsonValue(), async (namespace, key, value) => {
                const service = createService();
                await service.set(namespace, key, value);
                await service.delete(namespace, key);
                const result = await service.get(namespace, key);
                assert.equal(result.hit, false);
            }),
            { numRuns: 100 },
        );
    });

    test(`[${label}] Feature: cache-provider-abstraction, Property 4: has() 与 get() 的命中语义一致`, async (t: TestContext) => {
        t.mock.timers.enable({ apis: ["Date"] });
        await fc.assert(
            fc.asyncProperty(
                trickyString,
                trickyString,
                fc.jsonValue(),
                fc.constantFrom("never", "fresh", "expired"),
                fc.integer({ min: 1, max: 50 }),
                async (namespace, key, value, state, ttlSeconds) => {
                    const service = createService();
                    if (state !== "never") {
                        await service.set(namespace, key, value, { ttlSeconds });
                        if (state === "expired") {
                            t.mock.timers.tick((ttlSeconds + 1) * 1000);
                        }
                    }
                    const getResult = await service.get(namespace, key);
                    const hasResult = await service.has(namespace, key);
                    assert.equal(hasResult, getResult.hit);
                },
            ),
            { numRuns: 100 },
        );
    });

    test(`[${label}] Feature: cache-provider-abstraction, Property 5: 批量写入等价于逐条写入`, async () => {
        await fc.assert(
            fc.asyncProperty(
                fc.uniqueArray(fc.tuple(trickyString, trickyString), {
                    selector: ([namespace, key]) => buildCacheKey(namespace, key),
                    minLength: 1,
                    maxLength: 5,
                }),
                fc.array(fc.jsonValue(), { minLength: 1, maxLength: 5 }),
                async (pairs, values) => {
                    const n = Math.min(pairs.length, values.length);
                    const entries = pairs
                        .slice(0, n)
                        .map(([namespace, key], i) => ({ namespace, key, value: values[i] }));
                    const service = createService();
                    await service.setMany(entries);
                    for (const entry of entries) {
                        const result = await service.get(entry.namespace, entry.key);
                        assert.equal(result.hit, true);
                        if (result.hit) {
                            assertJsonEquivalent(result.value, entry.value);
                        }
                    }
                },
            ),
            { numRuns: 100 },
        );
    });

    test(`[${label}] Feature: cache-provider-abstraction, Property 6: TTL 耗尽后必然未命中`, async (t: TestContext) => {
        t.mock.timers.enable({ apis: ["Date"] });
        await fc.assert(
            fc.asyncProperty(
                trickyString,
                trickyString,
                fc.jsonValue(),
                fc.integer({ min: 1, max: 50 }),
                async (namespace, key, value, ttlSeconds) => {
                    const service = createService();
                    await service.set(namespace, key, value, { ttlSeconds });
                    t.mock.timers.tick(ttlSeconds * 1000 + 1);
                    const result = await service.get(namespace, key);
                    assert.equal(result.hit, false);
                },
            ),
            { numRuns: 100 },
        );
    });

    test(`[${label}] Feature: cache-provider-abstraction, Property 7: 未指定 TTL 时应用平台默认值`, async () => {
        await fc.assert(
            fc.asyncProperty(
                trickyString,
                trickyString,
                fc.jsonValue(),
                fc.integer({ min: 1, max: 3600 }),
                async (namespace, key, value, defaultTtlSeconds) => {
                    const service = createService({ defaultTtlSeconds });
                    await service.set(namespace, key, value);
                    const ttlResult = await service.ttl(namespace, key);
                    assert.equal(ttlResult.exists, true);
                    if (ttlResult.exists) {
                        assert.equal(ttlResult.remainingSeconds, defaultTtlSeconds);
                    }
                },
            ),
            { numRuns: 100 },
        );
    });

    test(`[${label}] Feature: cache-provider-abstraction, Property 8: 剩余存活时间查询的边界一致性`, async (t: TestContext) => {
        t.mock.timers.enable({ apis: ["Date"] });
        const ttlAndDelta = fc.integer({ min: 1, max: 100 }).chain((n) =>
            fc.record({ n: fc.constant(n), delta: fc.integer({ min: 0, max: n - 1 }) }),
        );
        await fc.assert(
            fc.asyncProperty(
                trickyString,
                trickyString,
                fc.jsonValue(),
                ttlAndDelta,
                async (namespace, key, value, { n, delta }) => {
                    const service = createService();
                    await service.set(namespace, key, value, { ttlSeconds: n });
                    t.mock.timers.tick(delta * 1000);
                    const result = await service.ttl(namespace, key);
                    assert.equal(result.exists, true);
                    if (result.exists) {
                        assert.equal(result.remainingSeconds, n - delta);
                    }

                    const missing = await service.ttl(`${namespace}-missing`, key);
                    assert.equal(missing.exists, false);
                },
            ),
            { numRuns: 100 },
        );
    });

    test(`[${label}] Feature: cache-provider-abstraction, Property 9: 命名空间隔离，互不覆盖`, async () => {
        await fc.assert(
            fc.asyncProperty(
                trickyString,
                trickyString,
                trickyString,
                fc.jsonValue(),
                fc.jsonValue(),
                async (ns1, ns2, key, v1, v2) => {
                    fc.pre(buildCacheKey(ns1, key) !== buildCacheKey(ns2, key));
                    const service = createService();
                    await service.set(ns1, key, v1);
                    await service.set(ns2, key, v2);
                    const r1 = await service.get(ns1, key);
                    const r2 = await service.get(ns2, key);
                    assert.equal(r1.hit, true);
                    assert.equal(r2.hit, true);
                    if (r1.hit) assertJsonEquivalent(r1.value, v1);
                    if (r2.hit) assertJsonEquivalent(r2.value, v2);
                },
            ),
            { numRuns: 100 },
        );
    });

    test(`[${label}] Feature: cache-provider-abstraction, Property 16: 不可序列化值返回明确错误，不留假象`, async () => {
        await fc.assert(
            fc.asyncProperty(trickyString, trickyString, fc.string(), async (namespace, key, extraField) => {
                const service = createService();
                const fieldName = extraField.length > 0 ? extraField : "self";
                const circular: Record<string, unknown> = { [fieldName]: null };
                circular.self = circular;

                await assert.rejects(
                    () => service.set(namespace, key, circular),
                    (err: unknown) => err instanceof CacheSerializationError,
                );
                const hasResult = await service.has(namespace, key);
                const getResult = await service.get(namespace, key);
                assert.equal(hasResult, false);
                assert.equal(getResult.hit, false);
            }),
            { numRuns: 100 },
        );
    });
}
