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
import { buildSeedFixtureData } from "../packages/core/scripts/lib/seed-fixture-data.mjs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PKGS = join(ROOT, "packages");

// 装饰器识别规则与 perm-sync 共用一份，且模式装饰器从定义处解析——
// 名单散在多处手写是「漏认 @RequireSuperAdmin」和「漏认 @AnonymousAuth」
// 这两个 bug 的共同根因。详见该文件注释
const AUTH = makeAuthDecoratorClassifier(join(PKGS, "core/src"));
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
 *
 * 一个文件可以有多个 Controller 类（site.controller.ts 同时有 SiteController
 * 和 PublicSiteController）。类级状态必须**按类分段**：历史上整个文件共用
 * 一份类级状态，第二个类的 @Controller("public/site") 会覆盖第一个类的
 * base，于是 SiteController 的 @Get() 也被拼成 GET /public/site——
 * 端点标识撞名 ×2，而且 admin 端点的路径整体失真。现在遇到列 0 的类级
 * 装饰器开始累计 pending 上下文，`export class` 出现时提交为当前类上下文；
 * 下一个列 0 装饰器即新类的开始。
 */
function scanController(file, pkg) {
    const lines = readFileSync(file, "utf8").split("\n");
    const rows = [];

    // pending: 正在累计的类级装饰器；current: 已提交（export class 之后）的类上下文
    const freshPending = () => ({ perm: null, resource: null, kind: undefined, base: "" });
    let pending = freshPending();
    let current = null;

    let http = null;
    let perm = null;
    // undefined = 这个方法没声明认证模式(继承类级)。**不能初始化成 null**——
    // null 的语义是"显式声明要查码"，两者混淆会让类级的放行标记压不下去
    let kind = undefined;

    for (const l of lines) {
        const s = l.trim();
        const col0 = l === l.trimStart();

        // 类级区域：列 0 的装饰器或 export class
        if (col0 && (l.startsWith("@") || l.startsWith("export class"))) {
            if (l.startsWith("@")) {
                // 已有已提交的类上下文 → 这是下一个类的第一条装饰器
                if (current) {
                    current = null;
                    pending = freshPending();
                    http = null;
                    perm = null;
                    kind = undefined;
                }
                const m = /^@Perm\("([^"]+)"\)/.exec(l);
                if (m) pending.perm = m[1];
                const r = /^@PermResource\("([^"]+)"\)/.exec(l);
                if (r) pending.resource = r[1];
                const k = AUTH.kindOf(l);
                if (k !== undefined) pending.kind = k === "admin" ? null : k;
                const c = /^@Controller\(\s*"?([^")]*)/.exec(l);
                if (c) pending.base = c[1].replace(/"/g, "").trim();
            } else {
                // export class：提交 pending 为当前类上下文
                current = { ...pending };
                pending = freshPending();
            }
            continue;
        }
        if (!current) continue;

        const clsPerm = current.perm;
        const clsResource = current.resource;
        const clsKind = current.kind;
        const base = current.base;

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
            // 三态：undefined=没声明(继承类级)，"admin"=显式要查码(压过类级)，
            // 其他=归那一类。混成两态会让方法级的 @AdminAuth 顶不回类级的 @AnonymousAuth
            if (k !== undefined) kind = k === "admin" ? null : k;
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
            // **类级放行标记必须抑制码**。少了 clsKind 这一项就是个真洞:
            // 整个 controller 挂 @AnonymousAuth 后已经人人可进,而基线仍按
            // 类级 @PermResource 把它算成"只有持某码的角色能进"。
            // 反向验证过:漏掉时"给 role.controller 加类级 @AnonymousAuth"这个
            // 改动在基线上一条差异都不产生
            const effective = kind !== undefined ? kind : clsKind;
            const code = effective ? null : (perm || clsPerm || derived);
            rows.push({
                pkg,
                // **端点标识必须带包名。** 各服务都暴露 `/health` 与 `/metrics-lite`,
                // 不带包名时 mosaic-core 与 partner-service 的这两条撞成同一个字符串,
                // 而 `--check` 是按集合比的——撞名即静默合并。今天只影响两个探活接口,
                // 但两个服务哪天出现同路径不同码的管理端点,改动一边就会被掩盖。
                endpoint: `${pkg} ${http[0]} /${[base, http[1]].filter(Boolean).join("/").replace(/\/+/g, "/").replace(/^\//, "")}`,
                code: code || null,
                kind: code ? "admin" : (effective || "unmarked"),
            });
            http = null;
            perm = null;
            kind = undefined;
        }
    }
    return rows;
}

function scanEndpoints() {
    const rows = [];
    for (const pkg of readdirSync(PKGS)) {
        const src = join(PKGS, pkg, "src");
        if (!existsSync(src)) continue;
        // The endpoint label identifies the service, even if its source directory moves.
        const serviceKey = pkg === "core" ? "mosaic-core" : pkg;
        for (const f of controllerFiles(src)) rows.push(...scanController(f, serviceKey));
    }
    // 稳定排序，否则文件遍历顺序会让 diff 假阳
    return rows.sort((a, b) => (a.endpoint + a.code).localeCompare(b.endpoint + b.code));
}

// ─────────────────── 角色码（从 seed-definitions.ts） ───────────────────
//
// 角色权限的权威数据源是 packages/core/src/shared/database/
// seed-definitions.ts（onboarding-seed-abstraction spec）——它的 roleMenuSeed
// 已经并入了历史上 5 个迁移 SQL 文件（agent_seed.sql/form_tables.sql/
// i18n_tables.sql/perm_hardening_20260824.sql/service_ops_tables.sql）对
// op_sys_role_menu 的追加数据，是比直接解析 db/*.sql 更准确、更单一的来源。
// 提取逻辑与 optimus-ui fixture 同步共用一份（scripts/lib/seed-fixture-data.mjs），
// 避免这里再维护一份平行的"从 seed-definitions.ts 读数据"代码。
//
// op_sys_service_registry 的 perm_code（服务目录）不在 seed-definitions.ts
// 范围内——那部分数据还没有从 SQL 迁移出来，继续由 check-perm-codes.mjs
// 单独解析 db/*.sql（见该文件"授予侧 + 目录：种子 SQL"一节）。

const require = createRequire(import.meta.url);
require("ts-node/register");

const SEED_DEFINITIONS_PATH = join(PKGS, "core/src/shared/database/seed-definitions.ts");

function seedRoles() {
    const { roles, roleMenus } = buildSeedFixtureData(require, SEED_DEFINITIONS_PATH);
    const byRole = new Map();
    const names = {};

    for (const { id, name } of roles) {
        if (!byRole.has(id)) byRole.set(id, new Set());
        names[id] = name;
    }
    for (const { id, roleId, permissionCode } of roleMenus) {
        if (!byRole.has(roleId)) byRole.set(roleId, new Set());
        byRole.get(roleId).add(permissionCode);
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

/**
 * 非角色主体的通道。**这四类不消费权限码**，所以它们不在"角色 × 码"的模型里——
 * 但它们照样是"谁能碰到什么"，必须一起钉住。
 *
 * 加这几条之前有个洞：`--check` 只比 `access`，而 `access` 里只有角色。
 * 于是**新增一个匿名端点不会让基线变红**（`counts.total` 会变，但 counts 不参与比对）。
 * 把一个接口改成公开，是最需要有人看一眼的那种改动，却恰好是唯一不报警的。
 *
 * 顺带修掉一处口径误导：以前输出「普通用户 可访问 0」，读起来像"陌生人碰不到东西"。
 * 那个 0 说的是"按权限码可达 0"。实测不带任何 token 就能拿到 200 的有一批
 * （`/api/public/api-routes`、`/api/environment`、`POST /api/auth/introspect` …）。
 * 现在匿名单独成一条，数字直接摆出来。
 */
const NON_ROLE_LANES = [
    ["匿名:无凭据", "anon"],
    ["客户端用户:C端 token", "client"],
    ["服务身份:service token", "service"],
    ["超管专属:type=0", "superadmin"],
    ["管理会话:限定自助动作", "session"],
];

/** 分组打印。角色按码可达，非角色按主体类型——两者口径不同,混在一起印会被误读 */
function printAccess(snap) {
    const laneNames = new Set(NON_ROLE_LANES.map(([lane]) => lane));
    const roles = Object.keys(snap.access).filter((k) => !laneNames.has(k));
    console.log("  按权限码可达（角色）:");
    for (const r of roles) console.log(`    ${r.padEnd(14)} ${snap.access[r].length}`);
    console.log("  不消费权限码（另一类主体）:");
    for (const [lane] of NON_ROLE_LANES) console.log(`    ${lane.padEnd(22)} ${snap.access[lane].length}`);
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
    for (const [lane, kind] of NON_ROLE_LANES) {
        access[lane] = endpoints
            .filter((e) => e.kind === kind)
            .map((e) => e.endpoint)
            .sort();
    }

    // 标识必须唯一。撞名会在按集合比对时静默合并,基线就不再是逐条一致
    const dup = Object.entries(
        endpoints.reduce((m, e) => ((m[e.endpoint] = (m[e.endpoint] || 0) + 1), m), {}),
    ).filter(([, n]) => n > 1);
    if (dup.length) {
        throw new Error(
            `端点标识撞名 ${dup.length} 处，基线会把它们合并成一条：\n` +
                dup.map(([k, n]) => `  ${k} ×${n}`).join("\n"),
        );
    }

    // 每个端点必须恰好落进一类。不成立说明分类漏了一种 kind——
    // 那正是漏认 @RequireSuperAdmin / @AnonymousAuth 时的现象（端点掉进
    // 一个没人比对的桶里），所以这里直接拦住，不靠人去看数字对不对。
    const laneTotal = admin.length + NON_ROLE_LANES.reduce((n, [lane]) => n + access[lane].length, 0);
    if (laneTotal !== endpoints.length) {
        const seen = new Set(["admin", ...NON_ROLE_LANES.map(([, k]) => k)]);
        const strays = [...new Set(endpoints.filter((e) => !seen.has(e.kind)).map((e) => e.kind))];
        throw new Error(
            `端点分类不完整：${endpoints.length} 个端点只归类了 ${laneTotal} 个。\n` +
                `未纳入任何通道的 kind：${strays.join(", ") || "(无，说明有端点被重复计数)"}\n` +
                `请在 NON_ROLE_LANES 里给它一条通道，否则这些端点永远不会被基线比对。`,
        );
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
    printAccess(snap);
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
    printAccess(snap);
}
