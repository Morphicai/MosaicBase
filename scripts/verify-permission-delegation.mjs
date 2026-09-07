#!/usr/bin/env node
/**
 * `permission-delegation` 的端到端验证（openspec Group 9）。
 *
 *   node scripts/verify-permission-delegation.mjs
 *
 * **为什么必须有这个脚本**：层三、层四的判定在 service 层，读的是请求体与操作者身份。
 * 可达性基线看不见它们——基线只记「每个角色能访问哪些端点」，而这里的分歧是
 * **同一个端点对不同主体给出不同结果**。单测能钉住判定函数，但钉不住
 * 「守卫顺序 + DTO 剥离 + 路由挂载」这一整条链路是否真的接上了。
 * 所以每条规则都必须用真账号打一次真接口，看见 403 才算数。
 *
 * 它自己造 fixture、自己清理，不依赖库里现有的账号，也不改任何现有账号。
 * 密码运行时随机生成，只在内存里，不落文件、不进日志。
 *
 * 前置：`optimus-api` 在跑（默认 http://localhost:8084/api），数据库可连。
 */
import { readFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const BASE = process.env.API_BASE || "http://localhost:8084/api";

// ── 环境 ──────────────────────────────────────────────────────────

const envPath = join(ROOT, "packages/optimus-api/.env");
if (!existsSync(envPath)) {
    console.error(`没找到 ${envPath}——这个脚本只用于开发环境`);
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
const DB = env.DATABASE_NAME || "optimus";

let bcrypt;
try {
    bcrypt = require(join(ROOT, "packages/optimus-api/node_modules/bcryptjs"));
} catch {
    console.error("找不到 bcryptjs，先在 packages/optimus-api 下 pnpm install");
    process.exit(2);
}

const sql = (text) => {
    try {
        return execFileSync(
            "docker",
            ["exec", "-i", "-e", `MYSQL_PWD=${env.DATABASE_PASSWORD || ""}`, CONTAINER,
             "mysql", "-u" + (env.DATABASE_USERNAME || "root"),
             "--default-character-set=utf8mb4", "-N", "-B", DB],
            { input: text, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
        );
    } catch (e) {
        console.error("SQL 执行失败：", (e.stderr || e.message).toString().trim());
        process.exit(1);
    }
};

// ── fixture ───────────────────────────────────────────────────────

/** 统一前缀，清理时按它删——万一脚本中途挂了，人也能一眼看出哪些是它造的 */
const TAG = "_vt_";
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

/** 每个账号一个随机密码，只在内存里 */
const mkPass = () => {
    const password = randomBytes(18).toString("base64url");
    const salt = bcrypt.genSaltSync(10);
    return { password, salt, hash: bcrypt.hashSync(password, salt) };
};

const ROLES = {
    permadmin: { name: `${TAG}权限管理员`, codes: ["platform:permission:*", "platform:role:read"] },
    useradmin: { name: `${TAG}用户管理员`, codes: ["platform:user:*", "platform:role:*"] },
    target: { name: `${TAG}目标角色`, codes: ["platform:order:read"] },
};
const USERS = {
    // 只持「配权限」+「看角色」。故意**不给**任何业务权限——
    // 职责分离的正向验证就靠这一点
    permadmin: { account: `${TAG}permadmin`, type: 1, roles: ["permadmin"] },
    // 有 role:write 与 user:write，用来试 R2/R3 两条成员写入路径
    useradmin: { account: `${TAG}useradmin`, type: 1, roles: ["useradmin"] },
    // 超管，用来验证「豁免」那一半。用完硬删
    root: { account: `${TAG}root`, type: 0, roles: [] },
    // 「把别人加进角色」的那个别人。**不能拿 permadmin 当靶子**：
    // 一旦他成了 target 的成员，后面所有「permadmin 改 target」都会被 S1 拦掉，
    // 看起来像功能坏了，实际是 fixture 被上一阶段污染。第一次跑就是这么挂的
    victim: { account: `${TAG}victim`, type: 1, roles: [] },
};

const ids = { roles: {}, users: {} };
const creds = {};

function setup() {
    // 先清一遍，免得上次挂在中途留下残骸
    teardown(true);

    for (const [key, r] of Object.entries(ROLES)) {
        sql(`INSERT INTO op_sys_role (name, remark) VALUES (${q(r.name)}, ${q("permission-delegation 验证用，可删")});`);
        const id = sql(`SELECT id FROM op_sys_role WHERE name = ${q(r.name)} LIMIT 1;`).trim();
        ids.roles[key] = id;
        for (const c of r.codes) {
            sql(`INSERT INTO op_sys_role_menu (role_id, permission_code) VALUES (${id}, ${q(c)});`);
        }
    }

    for (const [key, u] of Object.entries(USERS)) {
        const { password, salt, hash } = mkPass();
        creds[key] = { account: u.account, password };
        // is_deleted 的枚举是反的：1=有效
        sql(
            `INSERT INTO op_sys_user (account, password, salt, full_name, type, status, is_deleted)
             VALUES (${q(u.account)}, ${q(hash)}, ${q(salt)}, ${q(u.account)}, ${u.type}, 1, 1);`,
        );
        const id = sql(`SELECT id FROM op_sys_user WHERE account = ${q(u.account)} LIMIT 1;`).trim();
        ids.users[key] = id;
        for (const r of u.roles) {
            sql(`INSERT INTO op_sys_user_role (user_id, role_id) VALUES (${id}, ${ids.roles[r]});`);
        }
    }
}

/**
 * 把 fixture 拉回声明的初始状态。**每个阶段开头都要调。**
 *
 * 这些断言会互相污染：一个阶段验证「把别人加进角色成功」，下一个阶段就发现
 * 操作者变成了目标角色的成员，于是被自我排除拦掉——读起来像规则坏了。
 * 更糟的是反过来：某条断言可能因为**错误的原因**通过（期望 403，实际收到的是
 * 自我排除的 403 而不是不可传递的 403）。所以状态必须每阶段重置，
 * 而不是靠把用例排成一个恰好能跑通的顺序。
 */
function resetFixture() {
    for (const [key, u] of Object.entries(USERS)) {
        sql(`DELETE FROM op_sys_user_role WHERE user_id = ${ids.users[key]};`);
        for (const r of u.roles) {
            sql(`INSERT INTO op_sys_user_role (user_id, role_id) VALUES (${ids.users[key]}, ${ids.roles[r]});`);
        }
    }
    for (const [key, r] of Object.entries(ROLES)) {
        sql(`DELETE FROM op_sys_role_menu WHERE role_id = ${ids.roles[key]};`);
        for (const c of r.codes) {
            sql(`INSERT INTO op_sys_role_menu (role_id, permission_code) VALUES (${ids.roles[key]}, ${q(c)});`);
        }
    }
}

function teardown(quiet = false) {
    // 硬删。这些是脚本造的，不走软删——留着才是问题（见 perm:audit 报的那条）
    //
    // **操作日志必须第一句删**，因为它要 JOIN op_sys_user 才能认出哪些是 fixture 的；
    // 等账号删完了就只剩一个 user_id，再也分不清是脚本造的还是真人操作的。
    // 不删的后果实测过：dev 库 261 行操作日志里 170 行是这个脚本的，
    // 84 条成功记录全部指向已硬删的角色 id——真要查一次人工授权变更，
    // 得先从这堆噪声里捞。
    sql(`
DELETE ol FROM op_sys_operation_log ol JOIN op_sys_user u ON u.id = ol.user_id WHERE u.account LIKE ${q(TAG + "%")};
DELETE rm FROM op_sys_role_menu rm JOIN op_sys_role r ON r.id = rm.role_id WHERE r.name LIKE ${q(TAG + "%")};
DELETE ur FROM op_sys_user_role ur JOIN op_sys_role r ON r.id = ur.role_id WHERE r.name LIKE ${q(TAG + "%")};
DELETE ur FROM op_sys_user_role ur JOIN op_sys_user u ON u.id = ur.user_id WHERE u.account LIKE ${q(TAG + "%")};
DELETE FROM op_sys_role WHERE name LIKE ${q(TAG + "%")};
DELETE FROM op_sys_user WHERE account LIKE ${q(TAG + "%")};
`);
    if (!quiet) console.log("\nfixture 已清理（角色 / 账号 / 授权 / 操作日志全部硬删）");
}

// ── HTTP ──────────────────────────────────────────────────────────

async function login(key) {
    const { account, password } = creds[key];
    const r = await fetch(`${BASE}/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // 开发环境图形验证码直通，随便 4 位
        body: JSON.stringify({ account, password, captchaId: "vt", verifyCode: "1234" }),
    });
    const j = await r.json();
    if (!j?.data?.accessToken) throw new Error(`${account} 登录失败：${j?.msg || r.status}`);
    // **accessToken 的值自带 `Bearer ` 前缀**，直接当 header 值用，别再拼一次。
    // 拼两次会得到 `Bearer Bearer eyJ...`——而 `verifyToken` 里有
    // `.replace("Bearer ", "")` 所以验签照样通过，只有随后的
    // `jwtService.decode` 返回 null，报出来是「Invalid token payload」。
    // 症状看着像"权限不对"，实际是认证阶段就没过，全部 401。
    // 前端 axios 也是原样用（`Authorization: storage("access-token")`）。
    return j.data.accessToken;
}

const tokens = {};

async function call(who, method, path, body) {
    const r = await fetch(`${BASE}${path}`, {
        method,
        headers: {
            "content-type": "application/json",
            authorization: tokens[who], // 已含 Bearer 前缀，见 login() 的注释
        },
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    let j = null;
    try { j = await r.json(); } catch { /* 有些错误响应不是 JSON */ }
    // 业务码与 HTTP 码都要看：守卫拒绝是 403，ResultData.fail 是 200 + 业务码
    return { http: r.status, code: j?.code, msg: j?.msg, data: j?.data };
}

/** 直接问库：某角色现在持有哪些码。断言「整份不生效」必须看库，不能只看响应 */
const codesOf = (roleKey) =>
    sql(`SELECT permission_code FROM op_sys_role_menu WHERE role_id = ${ids.roles[roleKey]} ORDER BY permission_code;`)
        .split("\n").filter(Boolean);

const rolesOf = (userKey) =>
    sql(`SELECT role_id FROM op_sys_user_role WHERE user_id = ${ids.users[userKey]} ORDER BY role_id;`)
        .split("\n").filter(Boolean);

// ── 断言 ──────────────────────────────────────────────────────────

const results = [];
const check = (id, desc, ok, detail) => {
    results.push({ id, desc, ok, detail });
    console.log(`  ${ok ? "✓" : "✗"} ${id}  ${desc}${detail ? `\n        ${detail}` : ""}`);
};

const isForbidden = (r) => r.http === 403;

async function run() {
    for (const k of Object.keys(USERS)) tokens[k] = await login(k);

    // ── 9.1 R3：那条一步提权 ───────────────────────────────────
    resetFixture();
    console.log("\n9.1  R3 · 建角色顺带把自己装进去（原来一个请求就是超管）");
    {
        const r = await call("useradmin", "POST", "/role", {
            name: `${TAG}提权尝试`,
            menuCodes: ["*"], // DTO 已不接受这个字段
        });
        const newId = r.data?.id;
        const codes = newId
            ? sql(`SELECT permission_code FROM op_sys_role_menu WHERE role_id = ${newId};`).split("\n").filter(Boolean)
            : [];
        const bound = newId
            ? sql(`SELECT 1 FROM op_sys_user_role WHERE role_id = ${newId} AND user_id = ${ids.users.useradmin};`).trim()
            : "";
        // **先要求请求真的成功了**。少了这一步，请求 401 时角色根本没建出来，
        // `codes.length === 0` 与 `bound === ""` 都空真通过——两条断言变成假阳性。
        // 第一次跑就踩到了：全场 401，唯独这两条"通过"
        check("9.1a", "menuCodes 被忽略，建出来是空角色",
            r.code === 200 && !!newId && codes.length === 0,
            `code ${r.code}  roleId ${newId ?? "未创建"}  落库的码：${JSON.stringify(codes)}`);
        check("9.1b", "创建者没有被自动绑进新角色",
            r.code === 200 && !!newId && bound === "",
            `code ${r.code}  自绑记录：${bound || "无"}`);
    }

    // ── 9.5 / 9.7 R6：授予提权类码 ─────────────────────────────
    resetFixture();
    console.log("\n9.5  R6 · 非超管授予命名空间级通配");
    for (const [code, want] of [["*", 403], ["platform:*", 403], ["platform:order:*", 200]]) {
        const before = codesOf("target");
        const r = await call("permadmin", "PUT", `/role/${ids.roles.target}/perms`, { menuCodes: [code] });
        const after = codesOf("target");
        const ok = want === 403
            ? isForbidden(r) && JSON.stringify(before) === JSON.stringify(after)
            : r.code === 200 && after.includes(code);
        check(`9.5·${code}`, want === 403 ? "被拒且库未变" : "正常生效", ok, `HTTP ${r.http}  库：${JSON.stringify(after)}`);
        if (want === 200) await call("permadmin", "PUT", `/role/${ids.roles.target}/perms`, { menuCodes: ["platform:order:read"] });
    }

    resetFixture();
    console.log("\n9.7  混入验证 · 9 个正常码 + 1 个 platform:*");
    {
        const before = codesOf("target");
        const codes = [...Array.from({ length: 9 }, (_, i) => `platform:res${i}:read`), "platform:*"];
        const r = await call("permadmin", "PUT", `/role/${ids.roles.target}/perms`, { menuCodes: codes });
        const after = codesOf("target");
        check("9.7", "整份不生效，另外 9 个也没进去", isForbidden(r) && JSON.stringify(before) === JSON.stringify(after),
            `HTTP ${r.http}  库：${JSON.stringify(after)}`);
    }

    // ── 9.4 R5：把「配权限」的能力配给别人 ─────────────────────
    resetFixture();
    console.log("\n9.4  R5 · 把「配权限」的能力发给同事（借他人之手改回自己）");
    for (const code of ["platform:permission:write", "platform:permission:*", "platform:role:write"]) {
        const before = codesOf("target");
        const r = await call("permadmin", "PUT", `/role/${ids.roles.target}/perms`, { menuCodes: [code] });
        check(`9.4·${code}`, "被拒且库未变", isForbidden(r) && JSON.stringify(before) === JSON.stringify(codesOf("target")),
            `HTTP ${r.http}`);
    }

    // ── 9.2 R1：改自己所属角色 ─────────────────────────────────
    resetFixture();
    console.log("\n9.2  R1 · 改自己所属角色的权限");
    {
        const before = codesOf("permadmin");
        const r = await call("permadmin", "PUT", `/role/${ids.roles.permadmin}/perms`, {
            menuCodes: ["platform:permission:*", "platform:role:read", "platform:content:*"],
        });
        check("9.2a", "改自己所属角色 → 403，库未变",
            isForbidden(r) && JSON.stringify(before) === JSON.stringify(codesOf("permadmin")), `HTTP ${r.http}`);

        const r2 = await call("permadmin", "PUT", `/role/${ids.roles.target}/perms`, {
            menuCodes: ["platform:order:read", "platform:content:read"],
        });
        check("9.2b", "改自己不属于的角色 → 成功", r2.code === 200 && codesOf("target").length === 2,
            `code ${r2.code}  库：${JSON.stringify(codesOf("target"))}`);
    }

    // ── 9.3 / 9.9 R2：成员关系两条写入路径 ─────────────────────
    resetFixture();
    console.log("\n9.3  R2 · 把自己加入角色（两条写入路径）");
    {
        const before = rolesOf("useradmin");
        const a = await call("useradmin", "POST", "/user/role/update", {
            userIds: [ids.users.useradmin], roleId: ids.roles.permadmin, type: "create",
        });
        check("9.3a", "POST /user/role/update 把自己加进去 → 403",
            isForbidden(a) && JSON.stringify(before) === JSON.stringify(rolesOf("useradmin")), `HTTP ${a.http}`);

        const b = await call("useradmin", "PUT", "/user", {
            id: ids.users.useradmin, roleIds: [ids.roles.useradmin, ids.roles.permadmin],
        });
        check("9.3b", "PUT /user 的 roleIds 把自己加进去 → 403",
            isForbidden(b) && JSON.stringify(before) === JSON.stringify(rolesOf("useradmin")), `HTTP ${b.http}`);

        // 靶子是 victim,不是 permadmin——见 USERS.victim 的注释
        const c = await call("useradmin", "POST", "/user/role/update", {
            userIds: [ids.users.victim], roleId: ids.roles.target, type: "create",
        });
        check("9.3c", "把别人加进角色 → 成功（这是本职）", c.code === 200,
            `code ${c.code}  对方角色：${JSON.stringify(rolesOf("victim"))}`);
    }

    resetFixture();
    console.log("\n9.9  移出自己仍可行（移出不扩大权力）");
    {
        const d = await call("useradmin", "POST", "/user/role/update", {
            userIds: [ids.users.useradmin], roleId: ids.roles.useradmin, type: "cancel",
        });
        check("9.9", "cancel 自己 → 成功", d.code === 200, `code ${d.code}  剩余角色：${JSON.stringify(rolesOf("useradmin"))}`);
        // 不在这里手工加回——下个阶段的 resetFixture 会做
    }

    // ── 9.6 职责分离：正向 ─────────────────────────────────────
    resetFixture();
    console.log("\n9.6  职责分离 · 配得了订单权限，自己看不了订单");
    {
        const r = await call("permadmin", "PUT", `/role/${ids.roles.target}/perms`, {
            menuCodes: ["platform:order:read"],
        });
        const granted = codesOf("target").includes("platform:order:read");
        check("9.6a", "能把 platform:order:read 配给别的角色", r.code === 200 && granted, `code ${r.code}`);

        const own = await call("permadmin", "GET", "/admin/order/list?page=0&size=1");
        check("9.6b", "他本人访问订单接口仍 403", isForbidden(own), `HTTP ${own.http}`);

        const list = await call("permadmin", "GET", "/role/list?page=0&size=50");
        const names = (list.data?.list || []).map((x) => x.name);
        check("9.6c", "看得到自己不属于的角色（可见性已与成员关系解耦）",
            list.code === 200 && names.includes(ROLES.target.name),
            `看到 ${names.length} 个角色`);
    }

    // ── 9.8 超管豁免 ───────────────────────────────────────────
    resetFixture();
    console.log("\n9.8  超管不受层三层四约束");
    {
        const a = await call("root", "PUT", `/role/${ids.roles.target}/perms`, { menuCodes: ["*"] });
        check("9.8a", "超管可以授予 *", a.code === 200 && codesOf("target").includes("*"), `code ${a.code}`);

        const b = await call("root", "PUT", `/role/${ids.roles.target}/perms`, {
            menuCodes: ["platform:permission:*", "platform:role:*"],
        });
        check("9.8b", "超管可以授予两种写能力", b.code === 200, `code ${b.code}`);

        // 超管本身不属于任何 fixture 角色，所以「改自己所属角色」要先把他放进去
        sql(`INSERT INTO op_sys_user_role (user_id, role_id) VALUES (${ids.users.root}, ${ids.roles.target});`);
        const c = await call("root", "PUT", `/role/${ids.roles.target}/perms`, { menuCodes: ["platform:order:read"] });
        check("9.8c", "超管可以改自己所属角色的权限", c.code === 200, `code ${c.code}`);

        const d = await call("root", "POST", "/user/role/update", {
            userIds: [ids.users.root], roleId: ids.roles.permadmin, type: "create",
        });
        check("9.8d", "超管可以把自己加进角色", d.code === 200, `code ${d.code}`);
    }

    // ── 11 超管管理：@RequireSuperAdmin 在 optimus-api 的第一次真实使用 ──
    resetFixture();
    console.log("\n11   超管管理 · @RequireSuperAdmin（平台侧第一次真用它）");
    {
        // 这个装饰器在 optimus-api 里一个端点都没用过,也就从未被验证过。
        // 守卫里它比码校验更早生效:非 type=0 一律 403,持什么码都没用。
        // 所以这条断言的对象是**守卫**,service 层测不到
        const a = await call("useradmin", "PUT", `/user/${ids.users.victim}/super-admin`, {
            isSuperAdmin: true,
        });
        const stillNormal = sql(
            `SELECT type FROM op_sys_user WHERE id = ${ids.users.victim};`,
        ).trim();
        check("11a", "普通管理员（持 platform:user:*）提升别人为超管 → 403",
            isForbidden(a) && stillNormal === "1",
            `HTTP ${a.http}  目标 type=${stillNormal}`);

        const b = await call("permadmin", "PUT", `/user/${ids.users.victim}/super-admin`, {
            isSuperAdmin: true,
        });
        check("11b", "权限管理员也不行（这不是权限码能换来的能力）", isForbidden(b), `HTTP ${b.http}`);

        const c = await call("root", "PUT", `/user/${ids.users.victim}/super-admin`, {
            isSuperAdmin: true,
        });
        const nowSuper = sql(`SELECT type FROM op_sys_user WHERE id = ${ids.users.victim};`).trim();
        check("11c", "超管可以提升 → type=0",
            c.code === 200 && nowSuper === "0",
            `code ${c.code}  目标 type=${nowSuper}`);

        // 现在库里有 2 个在用超管（root fixture + 被提升的 victim），可以降
        const d = await call("root", "PUT", `/user/${ids.users.victim}/super-admin`, {
            isSuperAdmin: false,
        });
        check("11d", "还有别的超管时可以降级",
            d.code === 200 && sql(`SELECT type FROM op_sys_user WHERE id = ${ids.users.victim};`).trim() === "1",
            `code ${d.code}`);

        // 请求体里塞 type 应当无效——DTO 只有 isSuperAdmin，没有 type
        const e = await call("root", "PUT", `/user/${ids.users.victim}/super-admin`, {
            isSuperAdmin: false, type: 0,
        });
        check("11e", "请求体夹带 type:0 不生效（DTO 里没这个字段）",
            sql(`SELECT type FROM op_sys_user WHERE id = ${ids.users.victim};`).trim() === "1",
            `code ${e.code}`);
    }

    // ── 既有的提权类码：能留、能删、不能加回 ───────────────────
    resetFixture();
    console.log("\n附加  既有的提权类码（这一条是 optimus-ui 往返测试逼出来的）");
    {
        // reset 已把 target 恢复成声明值,这里只额外塞一个"存量的提权类码"
        sql(`DELETE FROM op_sys_role_menu WHERE role_id = ${ids.roles.target};`);
        for (const c of ["platform:role:*", "platform:order:read"]) {
            sql(`INSERT INTO op_sys_role_menu (role_id, permission_code) VALUES (${ids.roles.target}, ${q(c)});`);
        }
        const keep = await call("permadmin", "PUT", `/role/${ids.roles.target}/perms`, {
            menuCodes: ["platform:role:*", "platform:order:read", "platform:content:read"],
        });
        check("附加a", "原样保留既有的 platform:role:* + 新增一个业务码 → 成功",
            keep.code === 200 && codesOf("target").includes("platform:role:*"), `code ${keep.code}`);

        const drop = await call("permadmin", "PUT", `/role/${ids.roles.target}/perms`, {
            menuCodes: ["platform:order:read"],
        });
        check("附加b", "删掉它 → 成功（清理存量的唯一办法）",
            drop.code === 200 && !codesOf("target").includes("platform:role:*"), `code ${drop.code}`);

        const readd = await call("permadmin", "PUT", `/role/${ids.roles.target}/perms`, {
            menuCodes: ["platform:order:read", "platform:role:*"],
        });
        check("附加c", "删掉之后再加回来 → 403", isForbidden(readd), `HTTP ${readd.http}`);
    }
}

// ── main ──────────────────────────────────────────────────────────

console.log(`验证 permission-delegation 层三层四 · ${BASE}`);
console.log("（判定在 service 层，可达性基线覆盖不到，所以每条都用真账号打真接口）");

setup();
let failed = 0;
try {
    await run();
} catch (e) {
    console.error("\n执行中断：", e.message);
    failed = 1;
} finally {
    teardown();
}

const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length} / ${results.length} 通过`);
if (bad.length) {
    console.log("\n未通过：");
    for (const b of bad) console.log(`  ${b.id}  ${b.desc}\n      ${b.detail}`);
}
process.exit(bad.length || failed ? 1 : 0);
