/**
 * permission 核心单测：node 原生 test runner，构建后跑 dist（与 server-sdk 同款）。
 * 覆盖 spec 全部场景 + 边界。这是纯函数包，没有 mock，测试即规格。
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
    parse, validate, validateGrant, format, matches,
    evaluate, can, canAny, definePermissions, belongsTo, holdsCode,
    defineCatalog,
    isNamespaceWideGrant, grantsPrivilegedCapability, isNonDelegatable,
    type Subject, type EvaluateRule,
} from "../index";

const admin = (...codes: string[]): Subject => ({ type: "admin", codes });
const service = (...codes: string[]): Subject => ({ type: "service", codes });

// ───────────────── parse / validate ─────────────────

test("解析合法三段码", () => {
    const r = parse("marketing:campaign:write");
    assert.equal(r.ok, true);
    assert.deepEqual(r.ok && { ...r, ok: undefined }, { ok: undefined, namespace: "marketing", resource: "campaign", action: "write" });
});

test("段数不对时指出收到几段", () => {
    for (const bad of ["marketing", "marketing:campaign", "a:b:c:d"]) {
        const r = parse(bad);
        assert.equal(r.ok, false, bad);
        assert.match((r as any).reason, /三段/);
    }
});

test("解析失败能指出是哪一段不合法", () => {
    assert.equal((parse("Marketing:campaign:write") as any).segment, "namespace");
    assert.equal((parse("marketing:Campaign:write") as any).segment, "resource");
    assert.equal((parse("marketing:campaign:Write") as any).segment, "action");
});

test("空段 / 空串 / 非字符串一律不合法", () => {
    for (const bad of ["", "::", "marketing::write", ":campaign:write", null, undefined, 42, {}]) {
        assert.equal(validate(bad as unknown), false, String(bad));
    }
});

test("段首必须是字母，长度上限 50", () => {
    assert.equal(validate("1marketing:campaign:read"), false);
    assert.equal(validate("-marketing:campaign:read"), false);
    assert.equal(validate(`${"a".repeat(50)}:campaign:read`), true);
    assert.equal(validate(`${"a".repeat(51)}:campaign:read`), false);
});

test("中划线合法，下划线与点不合法", () => {
    assert.equal(validate("marketing-service:user-profile:read-basic"), true);
    assert.equal(validate("marketing_service:campaign:read"), false);
    assert.equal(validate("marketing.service:campaign:read"), false);
});

// required 侧不接受通配 —— 否则声明方可以用通配放宽自己的门槛
test("具体码解析不接受通配，且理由点明原因", () => {
    const r = parse("marketing:campaign:*");
    assert.equal(r.ok, false);
    assert.match((r as any).reason, /通配/);
});

test("format 是 parse 的逆", () => {
    const r = parse("marketing:campaign:write");
    assert.ok(r.ok);
    assert.equal(format(r), "marketing:campaign:write");
});

// ───────────────── validateGrant（授予侧，允许后缀通配） ─────────────────

test("授予侧接受后缀通配", () => {
    for (const g of ["a:b:c", "a:b:*", "a:*", "a:*:*", "*"]) {
        assert.equal(validateGrant(g), true, g);
    }
});

test("授予侧拒绝中缀通配——命名空间边界不能被跨越", () => {
    for (const g of ["*:campaign:read", "*:*:read", "marketing:*:read", "*:b:*"]) {
        assert.equal(validateGrant(g), false, g);
    }
});

test("两段形态必须以通配收尾", () => {
    assert.equal(validateGrant("marketing:*"), true);
    assert.equal(validateGrant("marketing:campaign"), false);
});

// ───────────────── matches ─────────────────

test("精确匹配", () => {
    assert.equal(matches("marketing:campaign:write", "marketing:campaign:write"), true);
    assert.equal(matches("marketing:campaign:read", "marketing:campaign:write"), false);
});

test("后缀通配覆盖", () => {
    assert.equal(matches("marketing:campaign:*", "marketing:campaign:write"), true);
    assert.equal(matches("marketing:*", "marketing:campaign:write"), true);
    assert.equal(matches("marketing:*:*", "marketing:settlement:approve"), true);
});

test("全局通配覆盖一切合法要求", () => {
    assert.equal(matches("*", "marketing:campaign:write"), true);
    assert.equal(matches("*", "platform:user:read"), true);
});

test("不跨命名空间", () => {
    assert.equal(matches("marketing:*", "order:refund:approve"), false);
    assert.equal(matches("marketing:campaign:*", "marketing:settlement:read"), false);
});

test("中缀通配的授予不匹配任何要求", () => {
    assert.equal(matches("*:campaign:read", "marketing:campaign:read"), false);
});

// 要求侧写通配 = 声明方自己放宽门槛，必须挡掉
test("required 含通配一律不匹配", () => {
    assert.equal(matches("*", "marketing:campaign:*"), false);
    assert.equal(matches("marketing:campaign:*", "marketing:campaign:*"), false);
    assert.equal(matches("marketing:*", "marketing:*"), false);
});

test("非法输入不抛错，只是不匹配", () => {
    assert.equal(matches(null, "a:b:c"), false);
    assert.equal(matches("a:b:c", undefined), false);
    assert.equal(matches(42, {}), false);
});

// ───────────────── evaluate ─────────────────

test("持有覆盖该要求的码 → allowed，并给出命中的那条", () => {
    const d = evaluate(admin("other:x:y", "marketing:campaign:*"), "marketing:campaign:write");
    assert.equal(d.allowed, true);
    assert.equal(d.matched, "marketing:campaign:*");
    assert.equal(d.scope, "all");
});

test("不持有 → 拒绝，且带可入日志的原因", () => {
    const d = evaluate(admin("order:refund:approve"), "marketing:campaign:write");
    assert.equal(d.allowed, false);
    assert.equal(d.matched, undefined);
    assert.ok(d.reason);
});

test("空 codes fail-closed", () => {
    assert.equal(evaluate(admin(), "marketing:campaign:write").allowed, false);
});

// 判定失败和程序崩溃是两回事：拼错的码不该让守卫抛 500
test("非法 required fail-closed 且不抛异常", () => {
    for (const bad of ["Marketing:campaign:write", "marketing:campaign", "marketing:campaign:*", "", null]) {
        const d = evaluate(admin("*"), bad as unknown);
        assert.equal(d.allowed, false, String(bad));
        assert.match(d.reason!, /不合法/);
    }
});

test("缺主体 / codes 不是数组 → 拒绝而不抛", () => {
    assert.equal(evaluate(null, "a:b:c").allowed, false);
    assert.equal(evaluate(undefined, "a:b:c").allowed, false);
    assert.equal(evaluate({ type: "admin", codes: "nope" } as never, "a:b:c").allowed, false);
});

test("超管 * 通吃", () => {
    assert.equal(can(admin("*"), "anything:goes:here"), true);
});

test("主体类型不改变判定结果——service 与 admin 同码同结论", () => {
    const code = "user-profile:read-basic:x";
    assert.equal(
        can(admin(code), code),
        can(service(code), code),
    );
    assert.equal(can(service("marketing:campaign:*"), "marketing:campaign:write"), true);
});

// ───────────────── canAny ─────────────────

test("canAny 任一命中即可", () => {
    const s = admin("marketing:settlement:read");
    assert.equal(canAny(s, ["marketing:campaign:read", "marketing:settlement:read"]), true);
    assert.equal(canAny(s, ["marketing:campaign:read", "order:refund:approve"]), false);
});

// 这条容易写反：空数组直觉像"无限制"，实际语义必须是最严
test("canAny 空数组 fail-closed，超管也不例外", () => {
    assert.equal(canAny(admin("*"), []), false);
    assert.equal(canAny(admin("*"), undefined as never), false);
});

// ───────────────── 规则链 ─────────────────

test("可以追加规则，任一返回非 null 即采纳", () => {
    const always: EvaluateRule = function always() {
        return { allowed: true, scope: "own" as const, matched: "custom" };
    };
    const d = evaluate(admin("nope:nope:nope"), "marketing:campaign:write", { rules: [holdsCode, always] });
    assert.equal(d.allowed, true);
    assert.equal(d.scope, "own");
});

// codes 为空的短路属于 holdsCode 而不是 evaluate：将来"资源归属于自己"这类规则
// 与 codes 无关，一个 codes 为空但拥有资源的人应该由那条规则决定
test("codes 为空时仍进规则链，自定义规则有机会放行", () => {
    const owner: EvaluateRule = function owner() {
        return { allowed: true, scope: "own" as const, matched: "owner" };
    };
    assert.equal(evaluate(admin(), "marketing:campaign:write", { rules: [holdsCode, owner] }).allowed, true);
    // 默认规则链下行为不变
    assert.equal(evaluate(admin(), "marketing:campaign:write").allowed, false);
});

test("codes 不是数组时 holdsCode 跳过而不抛", () => {
    assert.equal(holdsCode({ type: "admin", codes: "nope" } as never, "a:b:c"), null);
    assert.equal(evaluate({ type: "admin", codes: "nope" } as never, "a:b:c").allowed, false);
});

test("默认规则链只有 holdsCode", () => {
    assert.equal(holdsCode.name, "holdsCode");
    assert.equal(holdsCode(admin("a:b:c"), "a:b:c")?.allowed, true);
    assert.equal(holdsCode(admin("a:b:c"), "x:y:z"), null);
});

// ───────────────── definePermissions ─────────────────

test("声明产出带类型的常量与扁平清单", () => {
    const P = definePermissions("marketing", {
        campaign: ["read", "write", "publish"],
        settlement: ["read", "approve"],
    });
    assert.equal(P.campaign.write, "marketing:campaign:write");
    assert.equal(P.settlement.approve, "marketing:settlement:approve");
    assert.equal(P.$namespace, "marketing");
    assert.deepEqual([...P.$all], [
        "marketing:campaign:read", "marketing:campaign:write", "marketing:campaign:publish",
        "marketing:settlement:read", "marketing:settlement:approve",
    ]);
});

test("产出的码全部能通过 validate", () => {
    const P = definePermissions("marketing-service", { "user-profile": ["read-basic"] });
    for (const code of P.$all) assert.equal(validate(code), true, code);
});

// 声明是启动期行为，此时抛错远好过运行期静默 403
test("非法 namespace / resource / action 在声明时抛错", () => {
    assert.throws(() => definePermissions("Marketing", { a: ["read"] }), /namespace/);
    assert.throws(() => definePermissions("marketing", { Campaign: ["read"] }), /resource/);
    assert.throws(() => definePermissions("marketing", { campaign: ["Read"] }), /action/);
    assert.throws(() => definePermissions("marketing", { campaign: [] }), /至少要声明一个 action/);
    assert.throws(() => definePermissions("marketing", null as never), /spec/);
});

test("产出对象冻结，防止运行期被改", () => {
    const P = definePermissions("marketing", { campaign: ["read"] });
    assert.throws(() => { (P as never as Record<string, unknown>).campaign = {}; }, TypeError);
});

// ───────────────── defineCatalog ─────────────────

test("目录产出与 definePermissions 一致的码,外加用途与来源", () => {
    const P = defineCatalog("marketing", {
        campaign: { purpose: "活动", actions: { read: "explicit", write: "derived" } },
    } as const);
    assert.equal(P.campaign.write, "marketing:campaign:write");
    assert.equal(P.$namespace, "marketing");
    assert.deepEqual([...P.$all], ["marketing:campaign:read", "marketing:campaign:write"]);
    assert.equal(P.$catalog.campaign.purpose, "活动");
    assert.equal(P.$catalog.campaign.actions.write, "derived");
});

// purpose 是授权界面向管理员解释这个资源的唯一来源,省了界面上就只剩一个码
test("缺 purpose 在声明时抛错", () => {
    assert.throws(
        () => defineCatalog("marketing", { campaign: { actions: { read: "explicit" } } } as never),
        /purpose/,
    );
    assert.throws(
        () => defineCatalog("marketing", { campaign: { purpose: "  ", actions: { read: "explicit" } } } as never),
        /purpose/,
    );
});

test("非法 source 在声明时抛错", () => {
    assert.throws(
        () => defineCatalog("marketing", { campaign: { purpose: "活动", actions: { read: "guessed" } } } as never),
        /source/,
    );
});

// 形态规则完全委托给 definePermissions,这条确保委托没断——
// 两份规则迟早会不一致,所以只能有一份
test("形态校验与 definePermissions 同源", () => {
    assert.throws(() => defineCatalog("Marketing", { a: { purpose: "x", actions: { read: "explicit" } } } as never), /namespace/);
    assert.throws(() => defineCatalog("marketing", { Campaign: { purpose: "x", actions: { read: "explicit" } } } as never), /resource/);
    assert.throws(() => defineCatalog("marketing", { campaign: { purpose: "x", actions: { Read: "explicit" } } } as never), /action/);
    assert.throws(() => defineCatalog("marketing", { campaign: { purpose: "x", actions: {} } } as never), /至少要声明一个 action/);
});

test("目录产出的码全部能通过 validate", () => {
    const P = defineCatalog("marketing-service", {
        "user-profile": { purpose: "用户档案", actions: { "read-basic": "explicit" } },
    } as const);
    for (const code of P.$all) assert.equal(validate(code), true, code);
});

test("目录产出对象冻结", () => {
    const P = defineCatalog("marketing", {
        campaign: { purpose: "活动", actions: { read: "explicit" } },
    } as const);
    assert.throws(() => { (P as never as Record<string, unknown>).campaign = {}; }, TypeError);
});

// 钉住类型映射本身:退化成 Record<string,string> 时这条会红两处
// (字面量赋值失败 + @ts-expect-error 变成未使用)。
// 注意它**不是**在钉 as const——见下一条。
test("目录产出字面量类型,拼错的动作编译期被抓", () => {
    const P = defineCatalog("marketing", {
        campaign: { purpose: "活动", actions: { read: "explicit", write: "explicit" } },
    } as const);
    const exact: "marketing:campaign:write" = P.campaign.write;
    assert.equal(exact, "marketing:campaign:write");
    // @ts-expect-error 拼错的 action 必须在编译期被抓到
    const typo = P.campaign.writ;
    assert.equal(typo, undefined);
});

// defineCatalog 不需要 as const,这是它相对 definePermissions 的实际好处:
// 动作是**对象的键**,TS 对键的推断天然保持字面量;definePermissions 收数组,
// 元素不加 as const 就退化成 string。这条钉住两种写法等价——
// 将来若有人把 catalog 的 actions 改成数组形态,这条会红。
test("目录不需要 as const:两种写法产出相同的字面量类型", () => {
    const withConst = defineCatalog("marketing", {
        campaign: { purpose: "活动", actions: { read: "explicit", write: "explicit" } },
    } as const);
    const without = defineCatalog("marketing", {
        campaign: { purpose: "活动", actions: { read: "explicit", write: "explicit" } },
    });
    const a: "marketing:campaign:write" = withConst.campaign.write;
    const b: "marketing:campaign:write" = without.campaign.write;
    assert.equal(a, b);
    // @ts-expect-error 不带 as const 时拼错同样要被抓到
    const typo = without.campaign.writ;
    assert.equal(typo, undefined);
});

// ───────────────── belongsTo ─────────────────

// 这是"子应用不能声明宽松码蹭可见性"的唯一防线
test("belongsTo 做归属校验", () => {
    assert.equal(belongsTo("marketing:campaign:read", "marketing"), true);
    assert.equal(belongsTo("platform:user:read", "marketing"), false);
    assert.equal(belongsTo("Dashboard", "marketing"), false);
    assert.equal(belongsTo("marketing:*", "marketing"), false, "通配不是具体码，不参与归属登记");
});

test("声明出的全部码都属于本命名空间", () => {
    const P = definePermissions("marketing", { campaign: ["read"], settlement: ["approve"] });
    assert.ok(P.$all.every((c) => belongsTo(c, "marketing")));
});

// ───────────────── 可跨环境 ─────────────────

test("不依赖任何 node 内置模块（浏览器可用）", () => {
    // 读的是编译产物而非源码：源码里没 import 不代表产物里没有
    // （tslib、helper 注入都可能在编译期冒出来）
    const src = readFileSync(join(__dirname, "..", "index.js"), "utf8");
    const requires = [...src.matchAll(/require\(["']([^"']+)["']\)/g)].map((m) => m[1]);
    assert.deepEqual(requires, [], `不应有任何运行时 require，实际: ${requires.join(", ")}`);
});

// ───────────────── 类型承诺 ─────────────────

// 带 `as const` 时，["read","write"] 保持字面量，产出 "marketing:campaign:write"。
// 少了它就退化成 `marketing:campaign:${string}`，拼错编译器不报——类型承诺就是空的。
test("带 as const 时产出字面量类型，不是模板串", () => {
    const P = definePermissions("marketing", { campaign: ["read", "write"] } as const);
    const exact: "marketing:campaign:write" = P.campaign.write;
    assert.equal(exact, "marketing:campaign:write");
    // @ts-expect-error 拼错的 action 必须在编译期被抓到
    const typo = P.campaign.writ;
    assert.equal(typo, undefined);
});

// 这条钉住"忘了 as const 会怎样"——不是为了鼓励这么写，而是让退化行为
// 有据可查：产出仍然可用（运行期完全正确），只是**丢掉编译期的拼写保护**。
// 将来消费方升到 TS 5.x、换回 `const S` 修饰符时，这条会变红，提醒去掉它。
test("忘了 as const 则退化成模板串类型（运行期仍正确）", () => {
    const P = definePermissions("marketing", { campaign: ["read", "write"] });
    assert.equal(P.campaign.write, "marketing:campaign:write");
    const loose: `marketing:campaign:${string}` = P.campaign.write;
    assert.equal(loose, "marketing:campaign:write");
});

// ─────────── 授予的授予 ───────────

// 这组断言钉的是「哪些码非超管不能发出去」。方向搞反(把待授予码放到
// matches 的要求侧)会让 platform:permission:* 静默漏过,而那正是
// 「借同事之手改回自己角色」那条路径的入口
test("全局与命名空间级通配不可授予", () => {
    for (const code of ["*", "platform:*", "platform:*:*", "marketing-service:*"]) {
        assert.equal(isNamespaceWideGrant(code), true, code);
        assert.equal(isNonDelegatable(code), true, code);
    }
});

test("资源级通配可以授予——「这个资源整个给他」不是提权", () => {
    for (const code of ["platform:order:*", "platform:content:*", "marketing-service:marketing:*"]) {
        assert.equal(isNamespaceWideGrant(code), false, code);
        assert.equal(isNonDelegatable(code), false, code);
    }
});

test("覆盖到不可传递能力的码不可授予", () => {
    for (const code of [
        "platform:permission:write",
        "platform:permission:*", // 通配形态最容易漏
        "platform:role:write",
        "platform:role:*",
    ]) {
        assert.equal(grantsPrivilegedCapability(code), true, code);
        assert.equal(isNonDelegatable(code), true, code);
    }
});

test("只读那一半可以授予——看得见角色不等于能改", () => {
    for (const code of ["platform:permission:read", "platform:role:read"]) {
        assert.equal(isNonDelegatable(code), false, code);
    }
});

// 职责分离的正向断言:权限管理员要能把业务权限配出去,
// 哪怕他自己一个业务权限都没有
test("普通业务码不受限制", () => {
    for (const code of ["platform:order:read", "platform:user:write", "vendor-service:app:*"]) {
        assert.equal(isNonDelegatable(code), false, code);
    }
});

test("非法码不算「命名空间级通配」,由 validateGrant 那条路径拒绝", () => {
    for (const code of ["", "*:b:c", "platform:*:read", null, 42]) {
        assert.equal(isNamespaceWideGrant(code), false, String(code));
    }
});
