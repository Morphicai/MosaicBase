import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { CacheFactory } from "../factory/cache-factory";
import { CacheProviderRegistry } from "../registry/cache-provider-registry";
import { MemoryCacheService, MemoryCacheConfig } from "../providers/memory-cache.service";
import { ConfigurationException } from "../errors";
import { ICacheService } from "../interfaces/cache-service.interface";

function registerBuiltins(): void {
    CacheProviderRegistry.register(
        "memory",
        (config?: unknown) => new MemoryCacheService(config as MemoryCacheConfig | undefined),
    );
}

// 每个测试前重置 Registry 并只保留内置 memory 注册，避免测试间的
// 自定义注册（如 Property 18 里的哨兵 Provider）互相污染。
beforeEach(() => {
    delete process.env.CACHE_PROVIDER;
    CacheProviderRegistry._resetForTests();
    registerBuiltins();
});

test("Feature: cache-provider-abstraction, Property 12: 非法配置值恒定降级为 Memory", () => {
    fc.assert(
        fc.property(
            fc.oneof(
                fc.constant(""),
                fc.string({ unit: fc.constantFrom(" ", "\t", "\n"), minLength: 1, maxLength: 5 }),
                fc.constant(undefined),
                fc.integer(),
                fc.boolean(),
                fc.constant(null),
            ),
            (invalidProvider) => {
                const factory = new CacheFactory({ provider: invalidProvider as unknown as string });
                const instance = factory.create();
                assert.ok(instance instanceof MemoryCacheService);
            },
        ),
        { numRuns: 100 },
    );
});

test("Feature: cache-provider-abstraction, Property 13: 单例幂等", () => {
    fc.assert(
        fc.property(fc.integer({ min: 2, max: 20 }), (callCount) => {
            const factory = new CacheFactory({ provider: "memory" });
            const first = factory.create();
            for (let i = 1; i < callCount; i++) {
                assert.equal(factory.create(), first);
            }
        }),
        { numRuns: 100 },
    );
});

test("Feature: cache-provider-abstraction, Property 18: Factory 严格通过 Registry 分派", () => {
    fc.assert(
        fc.property(
            fc.string({ minLength: 1 }).filter((s) => s.trim().length > 0),
            (name) => {
                const sentinel = {} as ICacheService;
                CacheProviderRegistry.register(name, () => sentinel);
                const factory = new CacheFactory({ provider: name });
                assert.equal(factory.create(), sentinel);
            },
        ),
        { numRuns: 100 },
    );
});

test("Feature: cache-provider-abstraction, Property 19: 未注册名称必然抛出明确配置错误", () => {
    fc.assert(
        fc.property(
            fc.string({ minLength: 1 }).filter((s) => s.trim().length > 0 && s !== "memory" && s !== "redis"),
            (unknownName) => {
                const factory = new CacheFactory({ provider: unknownName });
                assert.throws(() => factory.create(), (err: unknown) => err instanceof ConfigurationException);
            },
        ),
        { numRuns: 100 },
    );
});

test("Requirement 7.1: Provider 构造失败时记录错误日志并降级到 memory", () => {
    const failingName = "broken-provider";
    CacheProviderRegistry.register(failingName, () => {
        throw new Error("simulated connection failure");
    });
    const factory = new CacheFactory({ provider: failingName });

    const originalConsoleError = console.error;
    let loggedError = false;
    console.error = () => {
        loggedError = true;
    };
    try {
        const instance = factory.create();
        assert.ok(instance instanceof MemoryCacheService);
    } finally {
        console.error = originalConsoleError;
    }
    assert.equal(loggedError, true);
});

test("reset() 之后 create() 会重新解析并可能产出新实例", () => {
    const factory = new CacheFactory({ provider: "memory" });
    const first = factory.create();
    factory.reset();
    const second = factory.create();
    assert.notEqual(first, second);
});
