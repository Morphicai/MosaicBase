#!/usr/bin/env node
/**
 * 一次性迁移脚本：扁平权限码 → 三段码。跑完验证通过即可删除。
 *
 *   node scripts/migrate-perm-codes.mjs --dry    # 只打印会改什么
 *   node scripts/migrate-perm-codes.mjs          # 真改
 *
 * 改法（见 openspec/changes/permission-three-segment/design.md D2b）：
 *   类级 @Perm("X")   → @PermResource("ns:res")     动作由守卫按 HTTP 方法推
 *   方法级 @Perm("X") → @Perm("ns:res:action")      动作按该方法的 HTTP 动词
 *   3 个例外显式标 read（用 POST 实现的查询）
 */
import { readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DRY = process.argv.includes("--dry");

/** 旧码 → `namespace:resource` */
const MAP = {
    ContentManagement: "platform:content",
    DataCollections: "platform:dictionary",
    Files: "platform:file",
    PermUsers: "platform:user",
    DocumentManagement: "platform:document",
    PermRoles: "platform:role",
    ContentShortLink: "platform:short-link",
    I18nManagement: "platform:i18n",
    FormManagement: "platform:form",
    ServiceOps: "platform:service",
    ConfigCenter: "platform:contact",
    DatabaseBackup: "platform:backup",
    OperationLog: "platform:operation-log",
    AgentConsole: "platform:agent",
    OrderManagement: "platform:order",
    Appointment: "platform:appointment",
    RewardClaimRecord: "platform:reward-claim",
    ActivityCenter: "platform:activity",
    PermissionManagement: "platform:permission",
    PartnerManagement: "partner-service:partner",
    ExternalTaskReview: "partner-service:external-task",
    PartnerDataManagement: "partner-service:cache",
    DemoActivity: "demo-activity:app",
};

/**
 * 原本准备了一份"用 POST 实现的查询"覆盖清单（按 HTTP 方法会被推成 write）。
 * 核实后**一个都不需要**：那三个 `document/getXxx` 端点各自挂着
 * `@AllowAnonymous()` / `@AllowNoPerm()`，压根不走权限码校验。
 *
 * 留这段注释是因为"POST 实为读"是这套推导规则真实存在的失效模式，
 * 只是当前代码里恰好没有实例。以后出现了，在方法上显式写
 * `@Perm("ns:res:read")` 覆盖即可。
 */
const READ_OVERRIDES = new Set();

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

const changes = [];

function migrate(file) {
    const lines = readFileSync(file, "utf8").split("\n");
    const out = [];
    let touched = false;
    let usesResource = false;

    // 方法级 @Perm 需要知道它属于哪个 HTTP 方法。装饰器顺序不固定，
    // 所以先扫一遍：记下每个方法级 @Perm 所在行对应的 HTTP 动词与路径。
    const verbOf = new Map();
    let pendingVerb = null;
    let pendingPath = "";
    for (let i = 0; i < lines.length; i++) {
        const s = lines[i].trim();
        const h = /^@(Get|Post|Put|Patch|Delete)\(\s*"?([^")]*)/.exec(s);
        if (h) {
            pendingVerb = h[1].toUpperCase();
            pendingPath = h[2].replace(/"/g, "").trim();
        }
        if (/@Perm\("/.test(s) && lines[i].startsWith(" ") && pendingVerb) {
            verbOf.set(i, [pendingVerb, pendingPath]);
        }
        // 方法签名行 → 本组装饰器结束
        if (pendingVerb && s && !s.startsWith("@") && !s.startsWith("//") && !s.startsWith("*") && s.includes("(")) {
            pendingVerb = null;
            pendingPath = "";
        }
    }

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const m = /@Perm\("([^"]+)"\)/.exec(line);
        if (!m) {
            out.push(line);
            continue;
        }
        const old = m[1];
        const res = MAP[old];
        if (!res) {
            out.push(line);
            continue;
        }

        const isClassLevel = /^@Perm\("/.test(line);
        if (isClassLevel) {
            out.push(line.replace(/@Perm\("[^"]+"\)/, `@PermResource("${res}")`));
            usesResource = true;
            changes.push([file, `类级 ${old}`, `@PermResource("${res}")`]);
        } else {
            const [verb, path] = verbOf.get(i) || ["GET", ""];
            // 覆盖判定看路径里的方法名（`getResById/:id` 取首段）
            const head = (path.split("/")[0] || "").trim();
            const action = READ_OVERRIDES.has(head) ? "read" : verb === "GET" ? "read" : "write";
            out.push(line.replace(/@Perm\("[^"]+"\)/, `@Perm("${res}:${action}")`));
            changes.push([file, `方法级 ${verb} ${path} ${old}`, `@Perm("${res}:${action}")`]);
        }
        touched = true;
    }

    if (!touched) return;

    let text = out.join("\n");
    // 类级改成了 @PermResource，import 要跟上（同一处 import 里两个都可能用到）
    if (usesResource && !/\bPermResource\b/.test(text.split("\n").filter((l) => l.startsWith("import")).join("\n"))) {
        text = text.replace(
            /import\s*\{([^}]*\bPerm\b[^}]*)\}\s*from\s*(["'][^"']*(?:perm\.decorator|auth\.decorators)["'])/,
            (full, names, from) => `import {${names.replace(/\bPerm\b/, "Perm, PermResource")}} from ${from}`,
        );
    }
    if (!DRY) writeFileSync(file, text);
}

for (const pkg of readdirSync(join(ROOT, "packages"))) {
    const src = join(ROOT, "packages", pkg, "src");
    if (!existsSync(src)) continue;
    for (const f of controllerFiles(src)) migrate(f);
}

const byKind = changes.reduce((a, [, from]) => {
    const k = from.startsWith("类级") ? "类级" : "方法级";
    a[k] = (a[k] || 0) + 1;
    return a;
}, {});
console.log(`${DRY ? "[dry] " : ""}共 ${changes.length} 处：${JSON.stringify(byKind)}`);
for (const [f, from, to] of changes) {
    console.log(`  ${f.replace(ROOT + "/packages/", "").padEnd(64)} ${from}  →  ${to}`);
}
