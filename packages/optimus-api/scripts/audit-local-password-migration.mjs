/**
 * Read-only preflight for 1733380000000-LocalPasswordProvider.
 *
 * Run with the same DATABASE_* environment used by migration:run. It never
 * prints identifier values or modifies any table; a non-zero exit means the
 * migration must not be started until collisions are resolved.
 */
import mysql from "mysql2/promise";

const host = process.env.DATABASE_HOST || process.env.DB_HOST;
const user = process.env.DATABASE_USERNAME || process.env.DB_USERNAME;
const password = process.env.DATABASE_PASSWORD || process.env.DB_PASSWORD;
const port = Number(process.env.DATABASE_PORT || process.env.DB_PORT || 3306);
const database = process.env.DATABASE_NAME || process.env.DB_DATABASE;

if (!host || !user || !password || !database) {
    throw new Error("DATABASE_HOST, DATABASE_USERNAME, DATABASE_PASSWORD and DATABASE_NAME are required");
}

const connection = await mysql.createConnection({ host, port, user, password, database });
try {
    const [rows] = await connection.query(`SELECT \`identifier_kind\`, COUNT(DISTINCT \`user_id\`) AS \`conflict_count\`
FROM (
  SELECT 'username' AS \`identifier_kind\`, u.\`user_id\`, LOWER(TRIM(u.\`username\`)) AS \`normalized_value\`
  FROM \`op_biz_client_user\` u
  WHERE u.\`password_hash\` IS NOT NULL AND u.\`password_hash\` <> '' AND u.\`username\` IS NOT NULL AND TRIM(u.\`username\`) <> ''
  UNION ALL
  SELECT 'email' AS \`identifier_kind\`, u.\`user_id\`, LOWER(TRIM(u.\`email\`)) AS \`normalized_value\`
  FROM \`op_biz_client_user\` u
  WHERE u.\`password_hash\` IS NOT NULL AND u.\`password_hash\` <> '' AND u.\`email\` IS NOT NULL AND TRIM(u.\`email\`) <> ''
  UNION ALL
  SELECT 'phone' AS \`identifier_kind\`, u.\`user_id\`, REPLACE(REPLACE(REPLACE(REPLACE(TRIM(u.\`phone\`), ' ', ''), '-', ''), '(', ''), ')', '') AS \`normalized_value\`
  FROM \`op_biz_client_user\` u
  WHERE u.\`password_hash\` IS NOT NULL AND u.\`password_hash\` <> '' AND u.\`phone\` IS NOT NULL AND TRIM(u.\`phone\`) <> ''
) \`legacy_identifiers\`
GROUP BY \`identifier_kind\`, \`normalized_value\`
HAVING COUNT(DISTINCT \`user_id\`) > 1
LIMIT 101`);
    if (rows.length) {
        console.error(JSON.stringify({ ok: false, conflictKinds: rows.map((row) => ({ identifierKind: row.identifier_kind, userCount: Number(row.conflict_count) })) }));
        process.exitCode = 2;
    } else {
        console.log(JSON.stringify({ ok: true, message: "No normalized legacy local-identifier conflicts found." }));
    }
} finally {
    await connection.end();
}
