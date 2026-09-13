#!/usr/bin/env node
/**
 * 一次性迁移脚本：把 `op_sys_role_menu` 里存量的资源级通配码
 * （`ns:res:*`）展开成该资源当前实际存在的具体动作码（`ns:res:action`）。
 *
 *   node scripts/expand-wildcard-grants.mjs           # 只打印计划，不改库
 *   node scripts/expand-wildcard-grants.mjs --apply   # 真改，事务内
 *
 * 背景见 `openspec/changes/permission-model-gaps/design.md` 缺口①：
 * 通配授予把"这个资源现在有哪些动作"和"这个角色被批准了哪些动作"焊死成
 * 同一件事——明天给一个资源新增一个动作，所有持 `ns:res:*` 的角色不经
 * 任何人决定就自动多了这项权限。展开成具体码之后，新增动作不再回溯授予
 * 存量角色，需要有人重新点一次保存（`permission-model-gaps` 组2 已把
 * 「读写」档改成落具体码，这个脚本处理的是它落地前就已存在的存量数据）。
 *
 * 动作集合的来源与 `perm-sync.mjs` / 授权界面 `grantable-catalog` 同一份：
 * platform 命名空间读 `@optimus/platform-permissions`，子应用读各自的
 * `optimus-manifest.json`。**不读 service_registry.manifest 这个运行期
 * 表**——那是子应用自称的、可能滞后于真实代码的一份；展开这种改写授权
 * 数据的操作必须对着代码里的权威声明走，不能对着一份可能过期的自陈述走。
 *
 * 每一步都可回退：`--apply` 在单个事务里做 DELETE+INSERT，任何一行找不到
 * 动作映射就整体回滚并非零退出——没有"能展开多少展开多少"这回事，
 * 因为那意味着展开失败的角色会悄悄丢权限。
 */
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APPLY = process.argv.includes("--apply");

// ── 动作集合：与 perm-sync.mjs 同源 ──────────────────────────────

/** 粗糙但够用地把 TS 里 `defineCatalog("platform", { ... })` 的字面量对象抠出来。
 *  不用 ts-node/编译，保持这脚本零构建即可跑（呼应 perm-sync 的取舍）。 */
function loadPlatformCatalog() {
    const src = readFileSync(
        join(ROOT, "packages/platform-permissions/src/index.ts"),
        "utf8",
    );
    const map = new Map(); // resource -> Set<action>
    const resourceRe = /^\s{4}"?([\w-]+)"?:\s*\{/gm;
    let m;
    while ((m = resourceRe.exec(src))) {
        const resource = m[1];
        const bodyStart = m.index + m[0].length;
        // 找到这个资源块对应的 actions: { ... } 段——从 bodyStart 起找到下一个
        // 顶层 `},`（缩进 4 格收尾）作为块结束，块内正则抓 actions 的 key。
        const blockEndRe = /\n\s{4}\},/g;
        blockEndRe.lastIndex = bodyStart;
        const end = blockEndRe.exec(src);
        const block = src.slice(bodyStart, end ? end.index : src.length);
        const actions = new Set();
        const actionRe = /(\w[\w-]*):\s*"(?:explicit|derived)"/g;
        let am;
        while ((am = actionRe.exec(block))) actions.add(am[1]);
        if (actions.size) map.set(`platform:${resource}`, actions);
    }
    return map;
}

/** 子应用走各自 `optimus-manifest.json` 的 `permissions` 段，形状统一。 */
function loadManifestCatalog(namespace, manifestPath) {
    const json = JSON.parse(readFileSync(manifestPath, "utf8"));
    const map = new Map();
    for (const [resource, def] of Object.entries(json.permissions || {})) {
        map.set(`${namespace}:${resource}`, new Set(Object.keys(def.actions || {})));
    }
    return map;
}

function buildActionMap() {
    const map = new Map();
    for (const [k, v] of loadPlatformCatalog()) map.set(k, v);
    for (const [k, v] of loadManifestCatalog(
        "partner-service",
        join(ROOT, "packages/partner-service/src/optimus-manifest.json"),
    ))
        map.set(k, v);
    for (const [k, v] of loadManifestCatalog(
        "demo-activity",
        join(ROOT, "examples/demo-activity/optimus-manifest.json"),
    ))
        map.set(k, v);
    return map;
}

// ── 连库：与 perm-audit-superadmin-equivalent.mjs 同一套 docker exec 约定 ──

function loadEnv() {
    const envPath = join(ROOT, "packages/optimus-api/.env");
    if (!existsSync(envPath)) {
        console.error(`没找到 ${envPath}`);
        process.exit(2);
    }
    return Object.fromEntries(
        readFileSync(envPath, "utf8")
            .split("\n")
            .filter((l) => l.includes("=") && !l.trimStart().startsWith("#"))
            .map((l) => {
                const i = l.indexOf("=");
                return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
            }),
    );
}

function dbExec(sql, env) {
    const CONTAINER = process.env.DB_CONTAINER || "morphixai-cms-db-1";
    try {
        return execFileSync(
            "docker",
            ["exec", "-i", "-e", `MYSQL_PWD=${env.DATABASE_PASSWORD || ""}`, CONTAINER,
             "mysql", "-u" + (env.DATABASE_USERNAME || "root"),
             "--default-character-set=utf8mb4", "-N", "-B", env.DATABASE_NAME || "optimus"],
            { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
        );
    } catch (e) {
        console.error("SQL 执行失败：", (e.stderr || e.message).toString().trim());
        process.exit(1);
    }
}

// ── 主流程 ────────────────────────────────────────────────────────

const env = loadEnv();
const actionMap = buildActionMap();

const rows = dbExec(
    `SELECT id, role_id, permission_code FROM op_sys_role_menu WHERE permission_code LIKE '%:*';`,
    env,
)
    .split("\n")
    .filter(Boolean)
    .map((l) => {
        const [id, roleId, code] = l.split("\t");
        return { id, roleId, code };
    });

if (!rows.length) {
    console.log("没有通配码需要展开。");
    process.exit(0);
}

/** @type {{id: string, roleId: string, code: string, expanded: string[]}[]} */
const plan = [];
const unresolved = [];

for (const row of rows) {
    const resource = row.code.slice(0, -2); // 去掉尾部 ":*"
    const actions = actionMap.get(resource);
    if (!actions || !actions.size) {
        unresolved.push(row);
        continue;
    }
    plan.push({
        ...row,
        expanded: [...actions].sort().map((a) => `${resource}:${a}`),
    });
}

if (unresolved.length) {
    console.error(`有 ${unresolved.length} 行找不到动作映射，整体中止（不做部分展开）：`);
    for (const r of unresolved) console.error(`  role ${r.roleId}: ${r.code}`);
    process.exit(1);
}

console.log(`计划展开 ${plan.length} 行通配码 → ${plan.reduce((n, p) => n + p.expanded.length, 0)} 行具体动作码：\n`);
for (const p of plan) {
    console.log(`  role ${p.roleId}  ${p.code}  →  ${p.expanded.join(", ")}`);
}

if (!APPLY) {
    console.log("\n(dry run，未改库。确认无误后加 --apply 执行)");
    process.exit(0);
}

const deleteIds = plan.map((p) => p.id).join(",");
const insertValues = plan
    .flatMap((p) => p.expanded.map((code) => `(${p.roleId}, '${code}')`))
    .join(",\n  ");

const sql = `
START TRANSACTION;
DELETE FROM op_sys_role_menu WHERE id IN (${deleteIds});
INSERT INTO op_sys_role_menu (role_id, permission_code) VALUES
  ${insertValues};
COMMIT;
SELECT COUNT(*) AS remaining_wildcards FROM op_sys_role_menu WHERE permission_code LIKE '%:*';
`;

const result = dbExec(sql, env);
console.log("\n执行完成。残留通配码行数（应为 0）：", result.trim());
if (result.trim() !== "0") {
    console.error("残留不为 0，请人工核查——脚本没有自动回滚，因为 COMMIT 已经落地。");
    process.exit(1);
}
