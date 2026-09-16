import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCacheKey } from "../key";

test("普通 namespace/key 拼接", () => {
    assert.equal(buildCacheKey("ns", "k"), "ns:k");
});

test("namespace 含分隔符不会与相邻 key 产生歧义碰撞", () => {
    const a = buildCacheKey("a:b", "c");
    const b = buildCacheKey("a", "b:c");
    assert.notEqual(a, b);
});

test("namespace/key 含反斜杠同样不产生碰撞", () => {
    const a = buildCacheKey("a\\", "b");
    const b = buildCacheKey("a", "\\b");
    assert.notEqual(a, b);
});

test("相同 namespace/key 恒产生相同的存储键", () => {
    assert.equal(buildCacheKey("ns", "k"), buildCacheKey("ns", "k"));
});
