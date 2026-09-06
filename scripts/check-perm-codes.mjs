#!/usr/bin/env node
/**
 * 权限码形态的静态检查 —— 让"码写对了没有"变成一个可判定的问题。
 *
 *   node scripts/check-perm-codes.mjs
 *
 * 为什么需要它：三段码这套约定，**没有任何东西在运行期会因为写错而报错**。
 * 把 `@Perm("platform:content:read")` 敲成 `ContentManagement`，代码照样编译、
 * 服务照样启动、接口照样返回——只是所有非超管账号从此静默 403。
 * 迁移前那 22 个扁平码就是这么活了一年多的。
 *
 * 判定全部委托给 `@optimus/permission`，不在这里重写一份正则：
 * 检查器和守卫用的必须是同一套合法性定义，否则 CI 绿了线上照样错。
 *
 * 两侧的合法集合不同，**别搞反**：
 *   - 要求侧（`@Perm` / 菜单 requires / 目录 perm_code）→ `validate`，必须具体
 *   - 授予侧（种子里发给角色的码）→ `validateGrant`，允许后缀通配
 * 写反的后果是"要求"也能写成通配，等于让声明方自己把门放宽。
 *
 * **形态合法不等于没问题。** 光看码写得对不对，拦不住三类真实事故：
 *   - 越界：子服务声明 `platform:*` 下的码。命名空间是这套设计的安全支点，
 *     越界等于绕过归属——`belongsTo()` 早就写好了，但一直零调用点
 *   - 撞名：新模块选了 `platform:file`，不知道 OSS 已经占着。
 *     授一个 `platform:file:read` 顺带解锁了对方的接口，且没有任何提示
 *   - 手写判定：不走装饰器、自己 `perms.includes(code)`。通配码下恒为 false
 * 后两类各有一段专门的扫描；越界靠 `permissions.registry.json` 的 owner 声明。
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PKGS = join(ROOT, "packages");
const require = createRequire(import.meta.url);

let perm;
try {
    perm = require(join(PKGS, "permission/dist/index.js"));
} catch {
    console.error("@optimus/permission 没有构建产物，先跑 pnpm --filter @optimus/permission build");
    process.exit(2);
}
const { validate, validateGrant } = perm;

/** `@PermResource("ns:res")` 声明的是资源，动作由守卫推导，所以它只有两段 */
const validateResource = (s) => typeof s === "string" && validate(`${s}:read`);

const problems = [];
const flag = (file, line, msg) => problems.push({ file: relative(ROOT, file), line, msg });

function walk(dir, test, out = []) {
    let entries;
    try {
        entries = readdirSync(dir, { withFileTypes: true });
    } catch {
        return out;
    }
    for (const e of entries) {
        if (e.name === "node_modules" || e.name === "dist" || e.name === "build" || e.name.startsWith(".")) continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) walk(p, test, out);
        else if (test(e.name)) out.push(p);
    }
    return out;
}

// ── 资源清单 ──────────────────────────────────────────────────────
// 形态检查拦不住两类真实事故：撞名（新模块选了别人已占用的 resource）和
// 越界（子服务声明 platform 下的码）。清单是这两件事的唯一登记处。
const REGISTRY = join(ROOT, "permissions.registry.json");
let registry;
try {
    registry = JSON.parse(readFileSync(REGISTRY, "utf8"));
} catch (e) {
    console.error(`读不到 permissions.registry.json：${e.message}`);
    process.exit(2);
}
const registered = new Map(registry.resources.map((r) => [r.resource, r]));
const nsOwner = new Map(Object.entries(registry.namespaces).map(([ns, v]) => [ns, v.owner]));

/**
 * 包能声明哪个 namespace。
 *
 * 规则来自清单的 `namespaces[].owner`，而不是写死在脚本里——
 * 新拆一个服务时改清单即可，改这里的人才会去想"它归谁"。
 */
function namespaceAllowedFor(pkg, ns) {
    return nsOwner.get(ns) === pkg;
}

/** 记录每个 resource 实际被哪些文件声明了，用于反向校验 owners */
const declaredBy = new Map();

// ── 要求侧：后端装饰器 ────────────────────────────────────────────
for (const pkg of readdirSync(PKGS)) {
    const src = join(PKGS, pkg, "src");
    if (!existsSync(src)) continue;
    for (const file of walk(src, (n) => n.endsWith(".ts") || n.endsWith(".tsx"))) {
        const rel = relative(PKGS, file);
        const lines = readFileSync(file, "utf8").split("\n");
        lines.forEach((l, i) => {
            // 注释/文档里的示例不算数——但示例写错了同样会被人抄走，所以只跳过
            // 明显的说明行（以 * 或 // 开头），不跳过整块。
            const s = l.trim();
            if (s.startsWith("*") || s.startsWith("//")) return;

            /** 同一个 resource 的两处校验：登记过没有、namespace 归不归这个包 */
            const checkResource = (resource, line) => {
                const [ns] = resource.split(":");
                if (!namespaceAllowedFor(pkg, ns)) {
                    const owner = nsOwner.get(ns);
                    flag(
                        file,
                        line,
                        owner
                            ? `namespace "${ns}" 属于 ${owner}，${pkg} 不能声明它的码——命名空间边界是归属校验的支点`
                            : `namespace "${ns}" 未在 permissions.registry.json 登记`,
                    );
                    return;
                }
                if (!registered.has(resource)) {
                    flag(
                        file,
                        line,
                        `资源 "${resource}" 未登记。先在 permissions.registry.json 加一行并写清用途——` +
                            `这一步就是用来撞见"是不是已经有现成的"的`,
                    );
                    return;
                }
                if (!declaredBy.has(resource)) declaredBy.set(resource, new Set());
                declaredBy.get(resource).add(rel);
            };

            for (const m of l.matchAll(/@Perm\(\s*"([^"]*)"\s*\)/g)) {
                if (!validate(m[1])) {
                    flag(file, i + 1, `@Perm("${m[1]}") 不是合法的具体三段码`);
                    continue;
                }
                checkResource(m[1].split(":").slice(0, 2).join(":"), i + 1);
            }
            for (const m of l.matchAll(/@PermResource\(\s*"([^"]*)"\s*\)/g)) {
                if (!validateResource(m[1])) {
                    flag(file, i + 1, `@PermResource("${m[1]}") 应形如 namespace:resource`);
                    continue;
                }
                checkResource(m[1], i + 1);
            }
        });
    }
}

// ── 清单与代码互相对账 ────────────────────────────────────────────
// 只做单向检查（代码⊆清单）不够：清单会烂。owners 写错、模块删了却没清，
// 都会让"共用是有意的"这个前提悄悄失效。
for (const entry of registry.resources) {
    const actual = declaredBy.get(entry.resource) || new Set();
    const listed = new Set(entry.owners || []);

    for (const f of listed) {
        if (!actual.has(f)) {
            flag(REGISTRY, 0, `"${entry.resource}" 的 owners 列了 ${f}，但那里并没有声明这个资源`);
        }
    }
    for (const f of actual) {
        if (!listed.has(f)) {
            flag(
                REGISTRY,
                0,
                `"${entry.resource}" 被 ${f} 声明了，但不在 owners 里——` +
                    `多处共用一个资源是允许的，但必须显式列出（这正是区分"有意共用"和"不知情撞名"的地方）`,
            );
        }
    }
}

// ── 手写判定 ──────────────────────────────────────────────────────
// 上面三段只看**码写得对不对**，看不见"码比对得对不对"。三段码迁移时正是
// 这个盲区放跑了三处真实故障：agent-service 的 `perms.includes("AgentConsole")`、
// server-sdk 的 `hasPerm`、perm.controller 的批量校验——它们都不是装饰器，
// 扫描器一个都没碰到，而症状是"除超管外全员静默 403/false"。
//
// 通配码下 `includes` 恒为 false：用户持有 `platform:content:*`，
// 你拿 `platform:content:read` 去 includes，永远比不中。
// 判定必须走 `@optimus/permission` 的 matches。
// 只认**明确表示"主体持有的码"**的变量名。`codes` 这类泛名不列入：
// 勾选框的选中集合、查重用的数组都叫 codes，拿它们比对是对的。
// 一个动不动误报的检查很快会被 --no-verify 掉，宁可窄一点。
const PERM_ARRAY = /\b(perms|permissions|permCodes|userPermissions|heldCodes)\b[\w.?]*\.(includes|indexOf)\s*\(/;

for (const pkg of readdirSync(PKGS)) {
    const src = join(PKGS, pkg, "src");
    if (!existsSync(src)) continue;
    // 跳过 `.bak.` 备份文件。它们不参与构建（`routes.bak.new.js` 甚至 import
    // 了早已不存在的 `constants/menus`，根本跑不起来），但里面确实留着旧的
    // 手写判定。让检查器永远报一条无法修的问题，人只会学会忽略它。
    // 这些文件该删，删除不属于本次迁移的范围。
    for (const file of walk(src, (n) => /\.(ts|tsx|js|jsx)$/.test(n) && !/\.(spec|test|bak)\./.test(n))) {
        // 判定核心自己就是 matches 的实现，不该被自己的规则拦住
        if (file.includes(join("packages", "permission", "src"))) continue;
        readFileSync(file, "utf8").split("\n").forEach((l, i) => {
            const s = l.trim();
            if (s.startsWith("*") || s.startsWith("//")) return;
            const m = PERM_ARRAY.exec(l);
            if (!m) return;
            // `includes("*")` 是纯字面量比对，语义明确，不算手写判定
            if (/\.(includes|indexOf)\s*\(\s*["'`]\*["'`]\s*\)/.test(l)) return;
            flag(file, i + 1, `疑似手写权限判定 \`${m[0]}…\`——通配码下恒为 false，请改用 @optimus/permission 的 matches`);
        });
    }
}

// ── 要求侧：管理端菜单 requires ───────────────────────────────────
const routesFile = join(PKGS, "optimus-ui/src/constants/routes.js");
if (existsSync(routesFile)) {
    readFileSync(routesFile, "utf8").split("\n").forEach((l, i) => {
        const m = /requires:\s*\[([^\]]*)\]/.exec(l);
        if (!m) return;
        for (const q of m[1].matchAll(/'([^']*)'/g)) {
            if (!validate(q[1])) flag(routesFile, i + 1, `requires 里的 "${q[1]}" 不是合法的具体三段码`);
        }
    });
}

// ── 授予侧 + 目录：种子 SQL ───────────────────────────────────────
const dbDir = join(PKGS, "optimus-api/db");
const stripComments = (sql) =>
    sql.split("\n").map((l) => (l.trimStart().startsWith("--") ? "" : l)).join("\n");

for (const f of existsSync(dbDir) ? readdirSync(dbDir).filter((n) => n.endsWith(".sql")) : []) {
    const file = join(dbDir, f);
    const sql = stripComments(readFileSync(file, "utf8"));
    // 行号靠在原文里找该码第一次出现——SQL 一条 INSERT 常跨多行，
    // 精确定位不值得，能指到文件和码就够排查了
    const lineOf = (code) => sql.split("\n").findIndex((l) => l.includes(`'${code}'`)) + 1;

    for (const stmt of sql.matchAll(/INSERT[^;]*?`?op_sys_role_menu`?[^;]*?VALUES([^;]*);/gi)) {
        for (const row of stmt[1].matchAll(/\(\s*\d+\s*,\s*\d+\s*,\s*'([^']+)'\s*\)/g)) {
            if (!validateGrant(row[1])) flag(file, lineOf(row[1]), `授予的码 "${row[1]}" 形态非法`);
        }
    }

    // 目录的 perm_code 会被当成动态菜单的 requires，所以它属于**要求侧**，必须具体
    for (const stmt of sql.matchAll(/INSERT[^;]*?op_sys_service_registry`?\s*\(([^)]*)\)\s*VALUES([^;]*);/gis)) {
        const cols = stmt[1].split(",").map((c) => c.trim().replace(/`/g, ""));
        const idx = cols.indexOf("perm_code");
        if (idx < 0) continue;
        for (const row of splitRows(stmt[2])) {
            const raw = row[idx];
            if (!raw || raw === "NULL") continue;
            const code = raw.replace(/^'|'$/g, "");
            if (!validate(code)) flag(file, lineOf(code), `服务目录 perm_code "${code}" 必须是具体三段码（它会成为菜单的 requires）`);
        }
    }
}

/** 引号感知地切 `VALUES (...),(...)`——值里就有括号和逗号（`'演示活动(外部团队)'`） */
function splitRows(block) {
    const rows = [];
    let cur = null, field = "", inStr = false;
    for (let i = 0; i < block.length; i++) {
        const ch = block[i];
        if (inStr) {
            if (ch === "'" && block[i + 1] === "'") { field += "''"; i++; continue; }
            if (ch === "'") { inStr = false; field += ch; continue; }
            field += ch;
            continue;
        }
        if (ch === "'") { inStr = true; field += ch; continue; }
        if (ch === "(" && cur === null) { cur = []; field = ""; continue; }
        if (cur === null) continue;
        if (ch === ",") { cur.push(field.trim()); field = ""; continue; }
        if (ch === ")") { cur.push(field.trim()); rows.push(cur); cur = null; field = ""; continue; }
        field += ch;
    }
    return rows;
}

// ── 报告 ──────────────────────────────────────────────────────────
if (problems.length) {
    console.error(`权限码检查未通过，${problems.length} 处：\n`);
    for (const p of problems) console.error(`  ${p.file}:${p.line}\n    ${p.msg}`);
    console.error("\n三段码形如 namespace:resource:action（小写 slug）。");
    console.error("授予侧可用后缀通配（platform:content:*），要求侧必须具体。");
    process.exit(1);
}
console.log(
    "权限码检查通过：\n" +
        "  形态  装饰器 / 菜单 requires / 种子授予 / 服务目录 perm_code\n" +
        "  归属  每个 namespace 只由它的 owner 包声明\n" +
        "  登记  代码里的每个 resource 都在 permissions.registry.json 里，且 owners 与实际声明双向一致\n" +
        "  判定  没有绕过 @optimus/permission 的手写 includes",
);
