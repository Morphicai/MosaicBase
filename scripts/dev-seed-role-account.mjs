#!/usr/bin/env node
/**
 * 给**开发环境**种一个非超管账号。
 *
 *   node scripts/dev-seed-role-account.mjs <账号> <角色id>
 *   node scripts/dev-seed-role-account.mjs ops 2       # 运营
 *   node scripts/dev-seed-role-account.mjs readonly 4  # 自建的只读角色
 *
 * 为什么需要它:整套按角色授权的行为,在只有超管账号的机器上**根本跑不到**。
 * `type=0` 走 `['*']` 绕过全部判定,于是"管理员持有 ContentManagement 却进不去
 * 9 个页面"这种缺陷能安安静静活一年多——没人在日常开发里撞得到。
 *
 * 为什么是脚本而不是种子 SQL:种子文件要进仓库,而账号密码不该进仓库。
 * 这里密码**运行时随机生成、只打印一次、不落任何文件**。丢了就删账号重跑。
 *
 * 只连开发库(读 packages/optimus-api/.env),生产环境请用正常的用户管理界面。
 */
import { readFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

const [account, roleId] = process.argv.slice(2);
if (!account || !roleId) {
    console.error("用法: node scripts/dev-seed-role-account.mjs <账号> <角色id>");
    process.exit(2);
}
if (!/^[a-z][a-z0-9_-]{1,30}$/.test(account)) {
    console.error("账号只允许小写字母开头的 2–31 位字母数字/下划线/短横");
    process.exit(2);
}
if (!/^\d+$/.test(roleId)) {
    console.error("角色 id 必须是数字");
    process.exit(2);
}

// ── 连接信息从 .env 读，不写死 ────────────────────────────────────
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

const DB = env.DATABASE_NAME || "optimus";
const CONTAINER = process.env.DB_CONTAINER || "morphixai-cms-db-1";

let bcrypt;
try {
    bcrypt = require(join(ROOT, "packages/optimus-api/node_modules/bcryptjs"));
} catch {
    console.error("找不到 bcryptjs，先在 packages/optimus-api 下 pnpm install");
    process.exit(2);
}

// 24 字节 base64url ≈ 32 字符。够长到不必担心，短到还能手工输入
const password = randomBytes(24).toString("base64url");
const salt = bcrypt.genSaltSync(10);
const hash = bcrypt.hashSync(password, salt);

// 密码只经内存传给 mysql，不落 shell 历史、不落文件
const sql = `
START TRANSACTION;
SET @acct = ${JSON.stringify(account).replace(/"/g, "'")};
SET @rid  = ${roleId};

-- is_deleted 的枚举是反直觉的:1=有效, 0=已删除(见 UserDeleted)。
-- 写反了账号会"存在但查不到",排查方向完全指错
INSERT INTO op_sys_user (account, password, salt, full_name, type, status, is_deleted)
SELECT @acct, ${JSON.stringify(hash).replace(/"/g, "'")}, ${JSON.stringify(salt).replace(/"/g, "'")},
       CONCAT('dev-', @acct), 1, 1, 1
WHERE NOT EXISTS (SELECT 1 FROM op_sys_user WHERE account = @acct AND is_deleted = 1);

SET @uid = (SELECT id FROM op_sys_user WHERE account = @acct AND is_deleted = 1 LIMIT 1);

INSERT INTO op_sys_user_role (user_id, role_id)
SELECT @uid, @rid
WHERE NOT EXISTS (SELECT 1 FROM op_sys_user_role WHERE user_id = @uid AND role_id = @rid);

SELECT u.id, u.account, u.type, r.id AS role_id, r.name AS role_name
FROM op_sys_user u
JOIN op_sys_user_role ur ON ur.user_id = u.id
JOIN op_sys_role r ON r.id = ur.role_id
WHERE u.id = @uid;
COMMIT;
`;

let out;
try {
    out = execFileSync(
        "docker",
        ["exec", "-i", "-e", `MYSQL_PWD=${env.DATABASE_PASSWORD || ""}`, CONTAINER,
         "mysql", "-u" + (env.DATABASE_USER || "root"), "-t", DB],
        { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
    );
} catch (e) {
    console.error("执行失败：", e.stderr || e.message);
    process.exit(1);
}

console.log(out.trim());
console.log("\n" + "─".repeat(56));
console.log(`账号   ${account}`);
console.log(`密码   ${password}`);
console.log("─".repeat(56));
console.log("这个密码**只显示这一次**，任何地方都没有存。丢了就删账号重跑。");
console.log("开发环境的图形验证码是直通的，随便输 4 位即可。");
