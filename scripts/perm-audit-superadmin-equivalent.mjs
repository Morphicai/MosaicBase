#!/usr/bin/env node
/**
 * 盘点「`type != 0`，但持有的码等价于超管」的账号。
 *
 *   node scripts/perm-audit-superadmin-equivalent.mjs                  # 连开发库
 *   node scripts/perm-audit-superadmin-equivalent.mjs --from-sql <f>   # 离线分析种子 SQL
 *
 * **为什么需要它**：`permission-delegation` 的第四层（提权类码不可传递）
 * 只管**新的**授予，不回收既有授权。也就是说，加锁之后，锁之前就已经拿到
 * 等价超管权力的账号照样是等价超管——而且从此更不显眼，因为没人再能造出第二个。
 * 不先盘一遍就往下走，等于在一个已经有超管等价账号的系统上加锁。
 *
 * **不进 CI**：它查的是实例数据，CI 里没有实例。这是运维命令，不是静态检查。
 *
 * 两条判据（对应 design 里的回流路径）：
 *
 *   A. 持有全局 `*` 或命名空间级 `ns:*` —— 直接就是那个权力本身
 *   B. 同时持有 `platform:permission:write` 与 `platform:role:write`
 *      —— 可以造一个高权角色，再把自己加进去（R3 的手工版）
 *
 * B 单独看每一个码都是合法授予，只有**组合**才危险，所以逐码扫描发现不了它。
 */
import { readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

// 判定逻辑必须复用守卫那一份。在这里重写一遍正则，迟早会和实际判定分叉,
// 那时这个脚本会给出让人放心的假阴性
const { matches, isNamespaceWideGrant } = require(join(ROOT, "packages/permission/dist/index.js"));

const NEEDS_BOTH = ["platform:permission:write", "platform:role:write"];

/** @returns {{reasons: string[], hits: string[]}} 空 reasons 表示这个账号没问题 */
function judge(codes) {
    const reasons = [];
    const hits = [];

    const wide = codes.filter((c) => isNamespaceWideGrant(c));
    if (wide.length) {
        reasons.push(`持有命名空间级或全局通配：${wide.join(" / ")}`);
        hits.push(...wide);
    }

    const covered = NEEDS_BOTH.map((cap) => codes.filter((c) => matches(c, cap)));
    if (covered.every((list) => list.length)) {
        reasons.push(
            `同时覆盖「配权限」与「改角色」两种写能力（${covered
                .map((l, i) => `${NEEDS_BOTH[i]} ← ${l.join(",")}`)
                .join("；")}）——可造高权角色再把自己加进去`,
        );
        hits.push(...covered.flat());
    }

    return { reasons, hits: [...new Set(hits)] };
}

// ── 取数：两种来源，同一套判定 ────────────────────────────────────

/** @returns {Map<string, {account: string, type: number, codes: string[], roles: string[]}>} */
function fromDatabase() {
    const envPath = join(ROOT, "packages/optimus-api/.env");
    if (!existsSync(envPath)) {
        console.error(`没找到 ${envPath}。若只想离线看种子数据，用 --from-sql <文件>`);
        process.exit(2);
    }
    const env = Object.fromEntries(
        readFileSync(envPath, "utf8")
            .split("\n")
            .filter((l) => l.includes("=") && !l.trimStart().startsWith("#"))
            .map((l) => {
                const i = l.indexOf("=");
                return [l.slice(0, i).trim(), l.slice(i + 1).trim()];
            }),
    );
    const CONTAINER = process.env.DB_CONTAINER || "morphixai-cms-db-1";

    // is_deleted 的枚举是反直觉的：1=有效，0=已删除
    const sql = `
SELECT u.id, u.account, u.type, r.name AS role_name, rm.permission_code
FROM op_sys_user u
JOIN op_sys_user_role ur ON ur.user_id = u.id
JOIN op_sys_role r       ON r.id = ur.role_id
JOIN op_sys_role_menu rm ON rm.role_id = r.id
WHERE u.type <> 0 AND u.is_deleted = 1;
`;
    let out;
    try {
        out = execFileSync(
            "docker",
            ["exec", "-i", "-e", `MYSQL_PWD=${env.DATABASE_PASSWORD || ""}`, CONTAINER,
             "mysql", "-u" + (env.DATABASE_USERNAME || "root"), "-N", "-B", env.DATABASE_NAME || "optimus"],
            { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
        );
    } catch (e) {
        console.error("查库失败：", (e.stderr || e.message).toString().trim());
        console.error("（数据库没起时用 --from-sql 只能看种子，看不到实例的真实授权）");
        process.exit(1);
    }

    const users = new Map();
    for (const line of out.split("\n").filter(Boolean)) {
        const [id, account, type, roleName, code] = line.split("\t");
        if (!users.has(id)) users.set(id, { account, type: Number(type), codes: [], roles: [] });
        const u = users.get(id);
        u.codes.push(code);
        if (!u.roles.includes(roleName)) u.roles.push(roleName);
    }
    return users;
}

/**
 * 离线模式只能看到**种子里写死的授权**，看不到实例上后来配的。
 * 它的用途是验证判定逻辑本身，不能代替连库盘点。
 */
function fromSql(file) {
    const src = readFileSync(file, "utf8");

    const roleCodes = new Map(); // roleId -> string[]
    for (const m of src.matchAll(/INSERT[^;]*?op_sys_role_menu[^;]*?VALUES\s*([^;]+);/gis)) {
        for (const row of m[1].matchAll(/\(\s*\d+\s*,\s*(\d+)\s*,\s*'([^']+)'\s*\)/g)) {
            const [, roleId, code] = row;
            if (!roleCodes.has(roleId)) roleCodes.set(roleId, []);
            roleCodes.get(roleId).push(code);
        }
    }
    const roleNames = new Map();
    for (const m of src.matchAll(/INSERT[^;]*?op_sys_role[^_][^;]*?VALUES\s*([^;]+);/gis)) {
        for (const row of m[1].matchAll(/\(\s*(\d+)\s*,\s*'([^']*)'/g)) roleNames.set(row[1], row[2]);
    }

    const users = new Map();
    for (const m of src.matchAll(/INSERT[^;]*?op_sys_user_role[^;]*?VALUES\s*([^;]+);/gis)) {
        for (const row of m[1].matchAll(/\(\s*\d*\s*,?\s*(\d+)\s*,\s*(\d+)\s*\)/g)) {
            const [, userId, roleId] = row;
            if (!users.has(userId)) users.set(userId, { account: `user#${userId}`, type: 1, codes: [], roles: [] });
            const u = users.get(userId);
            u.codes.push(...(roleCodes.get(roleId) || []));
            u.roles.push(roleNames.get(roleId) || `role#${roleId}`);
        }
    }

    // 种子里通常一个成员都没有（管理员是初始化时建的超管）。
    // 那种情况下按**角色**报告，否则这个脚本在离线模式下永远是空的
    if (users.size === 0) {
        for (const [roleId, codes] of roleCodes) {
            users.set(`role:${roleId}`, {
                account: `（角色）${roleNames.get(roleId) || `role#${roleId}`}`,
                type: 1,
                codes,
                roles: [roleNames.get(roleId) || `role#${roleId}`],
                isRole: true,
            });
        }
    }
    return users;
}

// ── CLI ───────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const sqlIdx = args.indexOf("--from-sql");
const offline = sqlIdx >= 0;
const users = offline ? fromSql(args[sqlIdx + 1]) : fromDatabase();

if (offline) {
    console.log("离线模式：只看种子文件里的授权，看不到实例上后来配的。");
    console.log("判定逻辑与连库模式相同，但**不能代替**连库盘点。\n");
}

const flagged = [];
for (const [id, u] of users) {
    const { reasons, hits } = judge([...new Set(u.codes)]);
    if (reasons.length) flagged.push({ id, ...u, reasons, hits });
}

if (!flagged.length) {
    console.log(`扫描 ${users.size} 个非超管主体，没有等价超管的持有组合。`);
    process.exit(0);
}

console.log(`发现 ${flagged.length} 个非超管主体持有等价超管的权力：\n`);
for (const f of flagged) {
    console.log(`  ${f.account}${f.isRole ? "" : `  (id=${f.id}, type=${f.type})`}`);
    console.log(`    角色    ${f.roles.join(" / ")}`);
    for (const r of f.reasons) console.log(`    原因    ${r}`);
    console.log();
}
console.log("这不是新出现的问题——第四层只管新的授予，不回收既有授权。");
console.log("请超管逐个裁决：是收回这些码，还是把该账号改成正式超管（type=0）。");
// 退出码 0：这是盘点，不是检查。让它非零会诱使人把它接进 CI，
// 而 CI 里没有实例数据，只会得到一个永远绿的摆设
