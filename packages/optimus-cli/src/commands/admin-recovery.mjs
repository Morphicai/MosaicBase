// 受控管理员恢复（T08）：仅在本机、由能访问 API 数据目录的人执行。
// 不走 HTTP、不要求已有管理员会话、不设通用密码——产出随机临时密码，打印一次。
// 口令60分钟有效；登录只进入15分钟内的改密流程。

import { randomBytes } from "node:crypto";
import path from "node:path";

function resolveDatabasePath(env) {
  if (env.DATABASE_PROVIDER === "sqlite" || (!env.DATABASE_PROVIDER && !env.DATABASE_HOST)) {
    if (env.SQLITE_DATABASE_PATH) return path.resolve(env.SQLITE_DATABASE_PATH);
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

  const db = new Database(databasePath, { readonly: false, fileMustExist: true });
  try {
    const row = db.prepare("SELECT id FROM op_sys_user WHERE account = ? AND is_deleted = 1 AND status = 1 LIMIT 1").get(account);
    if (!row) throw new Error(`No admin user with account "${account}"`);

    const password = randomBytes(24).toString("base64url");
    const salt = await genSalt();
    const hashed = await hash(password, salt);
    const expiresAt = Date.now() + 60 * 60 * 1000;
    const changed = db.prepare("UPDATE op_sys_user SET password = ?, salt = ?, credential_version = credential_version + 1, must_change_password = 1, temporary_password_expires_at = ? WHERE id = ? AND status = 1 AND is_deleted = 1").run(hashed, salt, expiresAt, row.id);
    if (changed.changes !== 1) throw new Error("Account is no longer available for recovery");

    return {
      ok: true,
      account,
      userId: String(row.id),
      temporaryPassword: password, // printed exactly once; only its hash is persisted
      expiresAt,
      requiresPasswordChange: true,
      hint: "Log in within 60 minutes. The restricted session opens /recover to set a different password.",
    };
  } finally {
    db.close();
  }
}
