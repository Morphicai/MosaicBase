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

// ── 要求侧：后端装饰器 ────────────────────────────────────────────
for (const pkg of readdirSync(PKGS)) {
    const src = join(PKGS, pkg, "src");
    if (!existsSync(src)) continue;
    for (const file of walk(src, (n) => n.endsWith(".ts") || n.endsWith(".tsx"))) {
        const lines = readFileSync(file, "utf8").split("\n");
        lines.forEach((l, i) => {
            // 注释/文档里的示例不算数——但示例写错了同样会被人抄走，所以只跳过
            // 明显的说明行（以 * 或 // 开头），不跳过整块。
            const s = l.trim();
            if (s.startsWith("*") || s.startsWith("//")) return;

            for (const m of l.matchAll(/@Perm\(\s*"([^"]*)"\s*\)/g)) {
                if (!validate(m[1])) {
                    flag(file, i + 1, `@Perm("${m[1]}") 不是合法的具体三段码`);
                }
            }
            for (const m of l.matchAll(/@PermResource\(\s*"([^"]*)"\s*\)/g)) {
                if (!validateResource(m[1])) {
                    flag(file, i + 1, `@PermResource("${m[1]}") 应形如 namespace:resource`);
                }
            }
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
console.log("权限码检查通过：装饰器、菜单 requires、种子授予、服务目录 perm_code 形态均合法");
