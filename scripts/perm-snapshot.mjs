#!/usr/bin/env node
/**
 * 权限可达性快照 —— 三段码迁移的验收基准。
 *
 *   node scripts/perm-snapshot.mjs            # 打印摘要
 *   node scripts/perm-snapshot.mjs --write    # 写入基线文件
 *   node scripts/perm-snapshot.mjs --check    # 与基线比对，不一致则非零退出
 *
 * 为什么需要它：迁移要动 166 个端点、22 个码。任何一处漏改的表现都是
 * "某个人某个操作忽然 403"，而且在开发环境撞不到——唯一的真实账号是超管，
 * 走 `*` 全通。靠人眼扫 diff 在这个规模上不成立。
 *
 * 所以把"迁移做对了没有"化约成一个可判定的问题：
 * **同一个角色，迁移前后能访问的端点集合是否完全一致。**
 *
 * 快照记两样东西：
 *   endpoints —— 每个管理端端点要什么码（迁移会改这个，属于预期变化）
 *   access    —— 每个角色能访问哪些端点（**迁移绝不能改这个**）
 *
 * 比对只看 access。endpoints 变了是应该的，access 变了就是迁错了。
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { makeAuthDecoratorClassifier } from "./lib/auth-decorators.mjs";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PKGS = join(ROOT, "packages");

// 装饰器识别规则与 perm-sync 共用一份，且模式装饰器从定义处解析——
// 名单散在多处手写是「漏认 @RequireSuperAdmin」和「漏认 @AnonymousAuth」
// 这两个 bug 的共同根因。详见该文件注释
const AUTH = makeAuthDecoratorClassifier(join(PKGS, "optimus-api/src"));
const BASELINE = join(ROOT, "scripts/__snapshots__/perm-baseline.json");

// ─────────────────── 扫端点 ───────────────────

function controllerFiles(dir, out = []) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const e of entries) {
        if (e.name === "node_modules" || e.name === "dist" || e.name.startsWith(".")) continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) controllerFiles(p, out);
        else if (e.name.endsWith(".controller.ts")) out.push(p);
    }
    return out;
}

/**
 * 类级装饰器在**列 0**，方法级都有缩进——用这个区分。
 * 注意 `@Perm` 与 `@Controller` 的先后顺序不固定（TS 装饰器不要求顺序），
 * 所以扫全文件而不是只往上看几行。曾经因为只往上看漏判了 30 多个端点。
 */
function scanController(file, pkg) {
    const lines = readFileSync(file, "utf8").split("\n");
    const rows = [];

    let clsPerm = null;
    let clsResource = null;
    let clsKind = null;
    let base = "";
    for (const l of lines) {
        const m = /^@Perm\("([^"]+)"\)/.exec(l);
        if (m) clsPerm = m[1];
        const r = /^@PermResource\("([^"]+)"\)/.exec(l);
        if (r) clsResource = r[1];
        // 类级装饰器在列 0，所以直接把整行喂进去（未 trim 即代表未缩进）
        if (l === l.trimStart()) {
            const k = AUTH.kindOf(l);
            if (k) clsKind = k;
        }
        const c = /^@Controller\(\s*"?([^")]*)/.exec(l);
        if (c) base = c[1].replace(/"/g, "").trim();
    }

    let http = null;
    let perm = null;
    let kind = null;
    for (const l of lines) {
        const s = l.trim();
        const h = /^@(Get|Post|Put|Patch|Delete)\(\s*"?([^")]*)/.exec(s);
        if (h) http = [h[1].toUpperCase(), h[2].replace(/"/g, "").trim()];
        // 三个正则**必须锚定行首**。不锚定就会把文档注释里提到的装饰器当成真声明:
        // database-backup.controller 的类注释写着"这里曾经全员 @AllowNoPerm"(在讲历史),
        // 未锚定时它把 kind 置成 "anon",于是紧随其后的 POST /backups/trigger 被判成
        // 匿名端点、整条从 admin 集合里消失——基线少算一个端点,而且**两侧用的是同一个
        // 扫描器,所以"迁移前后一致"永远查不出这个洞**。
        // `l.startsWith(" ")` 拦不住:注释同样是缩进的。
        const p = /^@Perm\("([^"]+)"\)/.exec(s);
        if (p && l.startsWith(" ")) perm = p[1];
        if (l.startsWith(" ")) {
            const k = AUTH.kindOf(s);
            if (k) kind = k;
        }
        // @RequireSuperAdmin 必须单独成一类,**不能落进 unmarked**。
        // 守卫里它在码校验之前就判完:非 type=0 直接 403,持什么码都没用。
        // 不认它有两个后果:
        //   1. 挂在**没有**类级 @PermResource 的 controller 上 → 归入 unmarked,
        //      与"忘了声明权限"同桶。points.controller 那两个调试接口就是这样
        //   2. 挂在**有**类级 @PermResource 的 controller 上 → 被推导成
        //      `资源:write`,于是基线声称持该码的角色能进——而实际只有超管能进。
        //      user.controller 有类级 @PermResource,超管管理接口正落在这一档

        // 方法签名行：不是装饰器、不是注释、含左括号
        if (http && s && !s.startsWith("@") && !s.startsWith("//") && !s.startsWith("*") && !s.startsWith("/*") && s.includes("(")) {
            // **方法级的放行标记盖过类级 @Perm**。守卫里 allowNoPerm/allowAnonymous
            // 在码校验之前就 return 了，类上挂着 @Perm 也不生效。
            // 写反过（类级优先）会凭空多出几个"管理端端点"，让基线失真：
            // document.controller 上有类级 @Perm，但 getAppResource 等三个方法
            // 各自挂了 @AllowAnonymous/@AllowNoPerm，实际根本不查码。
            // 必须**镜像守卫的判定顺序**：方法级放行标记 > 方法级 @Perm >
            // 类级 @Perm > 类级 @PermResource + HTTP 方法推导。
            // 这里和守卫任何一处不一致，基线就会骗人。
            const derived = clsResource
                ? `${clsResource}:${http[0] === "GET" ? "read" : "write"}`
                : null;
            const code = kind ? null : (perm || clsPerm || derived);
            rows.push({
                pkg,
                endpoint: `${http[0]} /${[base, http[1]].filter(Boolean).join("/").replace(/\/+/g, "/").replace(/^\//, "")}`,
                code: code || null,
                kind: code ? "admin" : (kind || clsKind || "unmarked"),
            });
            http = null;
            perm = null;
            kind = null;
        }
    }
    return rows;
}

function scanEndpoints() {
    const rows = [];
    for (const pkg of readdirSync(PKGS)) {
        const src = join(PKGS, pkg, "src");
        if (!existsSync(src)) continue;
        for (const f of controllerFiles(src)) rows.push(...scanController(f, pkg));
    }
    // 稳定排序，否则文件遍历顺序会让 diff 假阳
    return rows.sort((a, b) => (a.endpoint + a.code).localeCompare(b.endpoint + b.code));
}

// ─────────────────── 角色码（从种子 SQL） ───────────────────

const stripComments = (sql) =>
    sql.split("\n").filter((l) => !l.trimStart().startsWith("--")).join("\n");

function seedRoles() {
    const dbDir = join(PKGS, "optimus-api/db");
    const byRole = new Map();
    const names = {};
    const files = readdirSync(dbDir).filter((f) => f.endsWith(".sql")).sort();

    for (const f of files) {
        const sql = stripComments(readFileSync(join(dbDir, f), "utf8"));
        for (const m of sql.matchAll(/INSERT[^;]*?`?op_sys_role`?\s*\([^)]*\)\s*VALUES\s*\(\s*(\d+)\s*,\s*'([^']+)'/gi)) {
            const id = Number(m[1]);
            if (!byRole.has(id)) byRole.set(id, new Set());
            names[id] = m[2];
        }
    }
    for (const f of files) {
        const sql = stripComments(readFileSync(join(dbDir, f), "utf8"));
        for (const stmt of sql.matchAll(/INSERT[^;]*?`?op_sys_role_menu`?[^;]*?VALUES([^;]*);/gi)) {
            for (const row of stmt[1].matchAll(/\(\s*\d+\s*,\s*(\d+)\s*,\s*'([^']+)'\s*\)/g)) {
                const id = Number(row[1]);
                if (!byRole.has(id)) byRole.set(id, new Set());
                byRole.get(id).add(row[2]);
            }
        }
    }
    return { byRole, names };
}

// ─────────────────── 判定 ───────────────────

/**
 * 是否覆盖。**同时支持扁平码与三段码**——迁移期间两种形态会共存，
 * 快照工具必须能横跨迁移前后，否则没法比对。
 * 这是本脚本唯一允许认扁平码的地方；产品代码里不允许（见 tasks 8.1）。
 */
function covers(granted, required) {
    if (granted === required) return true;
    if (granted === "*") return true;
    if (!granted.includes(":") || !required.includes(":")) return false;
    const g = granted.split(":");
    const r = required.split(":");
    for (let i = 0; i < g.length; i++) {
        if (g[i] === "*") return true;
        if (g[i] !== r[i]) return false;
    }
    return g.length === r.length;
}

function snapshot() {
    const endpoints = scanEndpoints();
    const admin = endpoints.filter((e) => e.kind === "admin");
    const { byRole, names } = seedRoles();

    const access = {};
    for (const [id, codes] of [...byRole].sort((a, b) => a[0] - b[0])) {
        const held = [...codes];
        access[`${id}:${names[id] || ""}`] = admin
            .filter((e) => held.some((h) => covers(h, e.code)))
            .map((e) => e.endpoint)
            .sort();
    }

    return {
        counts: {
            total: endpoints.length,
            admin: admin.length,
            codes: new Set(admin.map((e) => e.code)).size,
        },
        endpoints: admin.map((e) => ({ endpoint: e.endpoint, code: e.code })),
        access,
    };
}

// ─────────────────── CLI ───────────────────

const snap = snapshot();
const arg = process.argv[2];

if (arg === "--write") {
    writeFileSync(BASELINE, JSON.stringify(snap, null, 2) + "\n");
    console.log(`基线已写入 ${BASELINE.replace(ROOT + "/", "")}`);
    console.log(`  管理端端点 ${snap.counts.admin} / 码 ${snap.counts.codes}`);
    for (const [role, eps] of Object.entries(snap.access)) {
        console.log(`  ${role.padEnd(14)} 可访问 ${eps.length}`);
    }
} else if (arg === "--check") {
    if (!existsSync(BASELINE)) {
        console.error("没有基线文件，先跑 --write");
        process.exit(2);
    }
    const base = JSON.parse(readFileSync(BASELINE, "utf8"));
    let bad = 0;
    const roles = new Set([...Object.keys(base.access), ...Object.keys(snap.access)]);
    for (const role of [...roles].sort()) {
        const a = new Set(base.access[role] || []);
        const b = new Set(snap.access[role] || []);
        const lost = [...a].filter((x) => !b.has(x));
        const gained = [...b].filter((x) => !a.has(x));
        if (lost.length || gained.length) {
            bad++;
            console.error(`✗ ${role}`);
            lost.forEach((x) => console.error(`    少了 ${x}`));
            gained.forEach((x) => console.error(`    多了 ${x}`));
        } else {
            console.log(`✓ ${role.padEnd(14)} ${b.size} 个端点，与基线一致`);
        }
    }
    process.exit(bad ? 1 : 0);
} else {
    console.log(`端点 ${snap.counts.total}（管理端 ${snap.counts.admin}，${snap.counts.codes} 个码）`);
    for (const [role, eps] of Object.entries(snap.access)) {
        console.log(`  ${role.padEnd(14)} 可访问 ${eps.length}`);
    }
}
