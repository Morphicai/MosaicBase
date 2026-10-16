import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 编译后位于 dist/__tests__/，包根目录在其上两级。
const pkg = JSON.parse(readFileSync(join(__dirname, "../../package.json"), "utf-8"));

test("Requirement 10.2: package.json 字段符合仓库现有独立包模板", () => {
    assert.equal(pkg.name, "@mosaic-base/cache-contract");
    assert.equal(pkg.main, "dist/index.js");
    assert.equal(pkg.types, "dist/index.d.ts");
    assert.ok(pkg.publishConfig && typeof pkg.publishConfig.registry === "string" && pkg.publishConfig.registry.length > 0);
    assert.deepEqual(pkg.files, ["dist"]);
});
