import { test } from "node:test";
import assert from "node:assert/strict";
import { validate, belongsTo } from "@optimus/permission";
import { PLATFORM, PLATFORM_CODES, PLATFORM_CATALOG } from "../index";

test("每个码都是合法的具体三段码", () => {
    for (const code of PLATFORM_CODES) assert.equal(validate(code), true, code);
});

// 命名空间是这套设计的安全支点。这个包若混进别人的码，
// 平台就在用自己的权威给别人发权限
test("全部码都属于 platform 命名空间", () => {
    for (const code of PLATFORM_CODES) assert.equal(belongsTo(code, "platform"), true, code);
});

test("没有重复的码", () => {
    assert.equal(new Set(PLATFORM_CODES).size, PLATFORM_CODES.length);
});

// purpose 是授权界面向管理员解释这个资源的唯一来源。
// defineCatalog 在声明期就会拦空 purpose，这条是防它被改坏
test("每个资源都有非空 purpose", () => {
    for (const [resource, entry] of Object.entries(PLATFORM_CATALOG)) {
        assert.equal(typeof entry.purpose, "string", resource);
        assert.notEqual(entry.purpose.trim(), "", resource);
    }
});

test("每个资源至少有一个动作，且 source 合法", () => {
    for (const [resource, entry] of Object.entries(PLATFORM_CATALOG)) {
        const actions = Object.entries(entry.actions);
        assert.ok(actions.length > 0, resource);
        for (const [action, source] of actions) {
            assert.ok(
                source === "explicit" || source === "derived",
                `${resource}.${action} = ${source}`,
            );
        }
    }
});

// 钉住类型映射：退化成 Record<string,string> 时这条会红
test("产出字面量类型，拼错的动作编译期被抓", () => {
    const exact: "platform:order:read" = PLATFORM.order.read;
    assert.equal(exact, "platform:order:read");
    // @ts-expect-error order 只有 read，没有 write
    const nope = PLATFORM.order.write;
    assert.equal(nope, undefined);
});

// 这几个资源只有 read，是**逐个 controller 人工核对过**的事实：
// activity 1 个 @Get、operation-log 5 个全 @Get、order 3 个全 @Get。
// 哪天给它们加了写接口，perm:sync --check 会红，改完这条也要跟着改。
test("只读资源确实只有 read", () => {
    for (const r of ["activity", "operation-log", "order", "appointment"] as const) {
        assert.deepEqual(
            Object.keys(PLATFORM_CATALOG[r].actions),
            ["read"],
            `${r} 现在有写动作了，说明加了写接口——确认那是有意的，然后改这条测试`,
        );
    }
});
