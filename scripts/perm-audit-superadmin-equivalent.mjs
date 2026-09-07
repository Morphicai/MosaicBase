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
/**
 * 连库跑一条只读 SQL，返回按 tab 切好的行。
 *
 * 抽出来是因为这个脚本要看**三套授权机制**，不只角色权限码：见文件末尾
 * `reportOtherMechanisms`。三处各写一遍 docker exec，早晚有一处忘了
 * `--default-character-set=utf8mb4`，中文变 `???`。
 */
function dbQuery(sql) {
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
    try {
        return execFileSync(
            "docker",
            // --default-character-set=utf8mb4 是必需的：不传的话中文（角色名、集合名）
            // 在管道里变成 `???`，而那正是这份报告里人唯一认得的东西
            ["exec", "-i", "-e", `MYSQL_PWD=${env.DATABASE_PASSWORD || ""}`, CONTAINER,
             "mysql", "-u" + (env.DATABASE_USERNAME || "root"),
             "--default-character-set=utf8mb4", "-N", "-B", env.DATABASE_NAME || "optimus"],
            { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
        )
            .split("\n")
            .filter(Boolean)
            .map((l) => l.split("\t"));
    } catch (e) {
        console.error("查库失败：", (e.stderr || e.message).toString().trim());
        console.error("（数据库没起时用 --from-sql 只能看种子，看不到实例的真实授权）");
        process.exit(1);
    }
}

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

    /*
     * **软删的账号也要拉出来。** `is_deleted` 的枚举是反直觉的（1=有效，0=已删除），
     * 而"删除"是虚拟的——把它改回 1 是一条 UPDATE。所以一个躺在高权角色里的
     * 软删账号是**潜伏**的等价超管，不是不存在的问题。只报活账号会漏掉它。
     *
     * 也不能用 JOIN 过滤掉"一个码都没有"的账号：那样输出会变成"扫描 0 个主体"，
     * 读起来像"系统里没有非超管账号"，而事实可能是有好几个、只是都没配权限。
     * 分不清这两者的报告，比没有报告更容易让人放心。
     */
    const sql = `
SELECT u.id, u.account, u.type, u.is_deleted,
       COALESCE(r.name, ''), COALESCE(rm.permission_code, '')
FROM op_sys_user u
LEFT JOIN op_sys_user_role ur ON ur.user_id = u.id
LEFT JOIN op_sys_role r       ON r.id = ur.role_id
LEFT JOIN op_sys_role_menu rm ON rm.role_id = r.id
WHERE u.type <> 0;
`;
    const rows = dbQuery(sql);

    const users = new Map();
    for (const [id, account, type, isDeleted, roleName, code] of rows) {
        if (!users.has(id)) {
            users.set(id, {
                account,
                type: Number(type),
                deleted: Number(isDeleted) === 0, // 反直觉：0 才是已删除
                codes: [],
                roles: [],
            });
        }
        const u = users.get(id);
        if (code) u.codes.push(code);
        if (roleName && !u.roles.includes(roleName)) u.roles.push(roleName);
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

const active = [];
const latent = []; // 软删的：现在登不进来，但"删除"是虚拟的，改回一个字段就复活
for (const [id, u] of users) {
    const { reasons, hits } = judge([...new Set(u.codes)]);
    if (!reasons.length) continue;
    (u.deleted ? latent : active).push({ id, ...u, reasons, hits });
}

// 先把口径说清楚。「扫描 0 个」如果不解释，读起来像"系统里没有非超管账号",
// 而事实可能是有好几个、只是都没配权限——那两件事的处置完全不同
const withCodes = [...users.values()].filter((u) => u.codes.length).length;
const deletedCount = [...users.values()].filter((u) => u.deleted).length;
console.log(
    `口径：${users.size} 个非超管主体，其中 ${withCodes} 个持有至少一个码` +
        (deletedCount ? `，${deletedCount} 个已软删` : "") +
        "。",
);

const report = (list, title) => {
    console.log(`\n${title}\n`);
    for (const f of list) {
        const tag = f.isRole ? "" : `  (id=${f.id}, type=${f.type}${f.deleted ? ", 已软删" : ""})`;
        console.log(`  ${f.account}${tag}`);
        console.log(`    角色    ${f.roles.join(" / ") || "（无）"}`);
        for (const r of f.reasons) console.log(`    原因    ${r}`);
        console.log();
    }
};

if (active.length) report(active, `发现 ${active.length} 个**在用**的非超管主体持有等价超管的权力：`);

if (latent.length) {
    report(
        latent,
        `另有 ${latent.length} 个**已软删**的主体，一旦恢复即为等价超管：`,
    );
    console.log("软删不是删除：`is_deleted` 从 0 改回 1 是一条 UPDATE，账号连同角色一起复活。");
    console.log("要么把它从高权角色里移出去，要么真删。留着它等于留一把备用钥匙。\n");
}

/**
 * 另外两套授权机制。
 *
 * 三段码不是这个系统里唯一的授权机制——review 时才发现还有两套，
 * 它们既不在权限模型里、也不在可达性基线里、也不进操作日志：
 *
 *   1. **字典集合的 accessType**（`op_sys_dictionary_collection`）
 *      `public-dictionary.controller` 挂 `@AnonymousAuth`，门禁下移到
 *      `dictionary.service.checkWriteAccess()`——而那个函数**只看集合的
 *      accessType，完全不看调用者是谁**。所以标成 `public_write` 的集合，
 *      公网上任何人都能写。这是有意设计（C 端报名表单就靠它），
 *      但"哪些集合开着"必须有人定期看一眼
 *
 *   2. **逐文档 ACL**（`op_sys_document_perm{user_id, role_id, document_id}`）
 *      按单篇文档授权给人或角色，粒度比三段码细，与三段码并行存在。
 *      基线看不见它：同一个 `platform:document:read` 端点对不同文档给出
 *      不同结果，而基线只比"端点集合"
 *
 * 报出来不代表有问题，是**别让它们继续隐形**。真正的收敛（要不要纳入统一模型）
 * 是产品决定，不是这个脚本能做的。
 */
function reportOtherMechanisms() {
    console.log("\n" + "─".repeat(60));
    console.log("另外两套授权机制（不在三段码模型内，一并列出）\n");

    const cols = dbQuery(
        "SELECT name, access_type FROM op_sys_dictionary_collection ORDER BY access_type, name;",
    );
    const open = cols.filter(([, t]) => t === "public_write");
    console.log(`1. 字典集合 ${cols.length} 个，其中 **${open.length} 个 public_write**`);
    console.log("   public_write = 不带任何凭据即可写入（checkWriteAccess 不看调用者身份）");
    for (const [name, t] of cols) {
        console.log(`   ${t === "public_write" ? "⚠" : " "} ${name.padEnd(26)} ${t}`);
    }

    const docs = dbQuery(`
SELECT COUNT(*), COUNT(DISTINCT document_id), COUNT(DISTINCT user_id), COUNT(DISTINCT role_id)
FROM op_sys_document_perm;`);
    const [total, byDoc, byUser, byRole] = (docs[0] || ["0", "0", "0", "0"]).map(Number);
    console.log(`\n2. 逐文档 ACL ${total} 条：覆盖 ${byDoc} 篇文档，涉及 ${byUser} 个用户 / ${byRole} 个角色`);
    console.log("   同一个端点对不同文档给出不同结果——可达性基线看不见这一层");
}

if (!active.length && !latent.length) {
    console.log("\n没有等价超管的持有组合。");
    reportOtherMechanisms();
    process.exit(0);
}

console.log("这不是新出现的问题——第四层只管新的授予，不回收既有授权。");
console.log("请超管逐个裁决：是收回这些码，还是把该账号改成正式超管（type=0）。");
reportOtherMechanisms();
// 退出码 0：这是盘点，不是检查。让它非零会诱使人把它接进 CI，
// 而 CI 里没有实例数据，只会得到一个永远绿的摆设
