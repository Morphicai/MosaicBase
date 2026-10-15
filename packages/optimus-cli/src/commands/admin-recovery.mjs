// 受控管理员恢复（T08）：仅在本机、由能访问 API 数据目录的人执行。
// 不走 HTTP、不要求已有管理员会话、不设通用密码——产出一次性随机密码，打印一次。
// 部署者拿到后登录应立即修改密码。

import { randomInt } from "node:crypto";
import path from "node:path";

const WORDS = [
  "apple", "bamboo", "cobalt", "dune", "ember", "fjord", "glade", "harbor",
  "ivory", "juniper", "karma", "lagoon", "meadow", "nebula", "onyx", "prairie",
  "quartz", "ridge", "sable", "tundra", "umber", "violet", "willow", "zephyr",
];

function randomPassword() {
  // 4 个词 + 3 个数字, 可人工读出, 熵: 24^4 * 1000 ≈ 3.3e8; 一次性救援用而已
  const words = Array.from({ length: 4 }, () => WORDS[randomInt(WORDS.length)]);
  return `${words.join("-")}-${randomInt(1000)}`;
}

function resolveDatabasePath(env) {
  if (env.DATABASE_PROVIDER === "sqlite" || (!env.DATABASE_PROVIDER && !env.DATABASE_HOST)) {
    // 默认 API 包下的 data/；DATA_DIR 可覆盖（复用 ormconfig.ts 的 fallback 值）
    const dataDir = env.DATA_DIR || path.join("packages", "optimus-api", "data");
    return path.resolve(dataDir, env.SQLITE_FILENAME || "optimus-api.sqlite");
  }
  throw new Error("admin reset-password currently requires the SQLite single-process shape (DATABASE_PROVIDER=sqlite).");
}

export async function resetAdminPassword(positional, { env = process.env } = {}) {
  const account = positional?.[0];
  if (!account) throw new Error("Usage: optimus admin reset-password <account>");
  if (account.startsWith("-")) throw new Error("Account must be a positional value, not a flag");

  const databasePath = resolveDatabasePath(env);

  // Import lazily so other CLI paths do not pay for native bindings / hashing at startup.
  const Database = (await import("better-sqlite3")).default;
  const bcrypt = (await import("bcryptjs")).default ?? (await import("bcryptjs"));
  const { genSalt, hash } = bcrypt;

  const db = new Database(databasePath, { readonly: false });
  try {
    const row = db.prepare("SELECT id FROM op_sys_user WHERE account = ? AND is_deleted = 1 LIMIT 1").get(account);
    if (!row) throw new Error(`No admin user with account "${account}"`);

    const password = randomPassword();
    const salt = await genSalt();
    const hashed = await hash(password, salt);
    db.prepare("UPDATE op_sys_user SET password = ?, salt = ?, credential_version = credential_version + 1 WHERE id = ?").run(hashed, salt, row.id);

    return {
      ok: true,
      account,
      userId: String(row.id),
      oneTimePassword: password, // printed exactly once; not persisted anywhere
      hint: "Log in with this password, then change it at /personal",
    };
  } finally {
    db.close();
  }
}
