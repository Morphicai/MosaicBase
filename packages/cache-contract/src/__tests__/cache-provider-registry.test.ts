import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { CacheProviderRegistry, CacheServiceFactory } from "../registry/cache-provider-registry";

test("Feature: cache-provider-abstraction, Property 17: 注册-解析往返", () => {
    fc.assert(
        fc.property(fc.string({ minLength: 1 }), fc.string({ minLength: 1 }), (name, otherName) => {
            fc.pre(name !== otherName);
            CacheProviderRegistry._resetForTests();
            const factory: CacheServiceFactory = () => ({}) as any;
            CacheProviderRegistry.register(name, factory);
            assert.equal(CacheProviderRegistry.resolve(name), factory);
            assert.equal(CacheProviderRegistry.resolve(otherName), undefined);
        }),
        { numRuns: 100 },
    );
});

test("同名重复注册以最后一次为准", () => {
    CacheProviderRegistry._resetForTests();
    const first: CacheServiceFactory = () => ({}) as any;
    const second: CacheServiceFactory = () => ({}) as any;
    CacheProviderRegistry.register("dup", first);
    CacheProviderRegistry.register("dup", second);
    assert.equal(CacheProviderRegistry.resolve("dup"), second);
});
