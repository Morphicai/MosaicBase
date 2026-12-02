import "reflect-metadata";
import { randomBytes, randomUUID } from "node:crypto";
import { ConnectionOptions, createConnection } from "typeorm";
import { SecretsManagement1793200000000 } from "../1793200000000-SecretsManagement";
import { SecretEnvironments1795200000000 } from "../1795200000000-SecretEnvironments";
import { SecretBindings1796100000000 } from "../1796100000000-SecretBindings";
import { SecretReferencesByName1796100200000 } from "../1796100200000-SecretReferencesByName";
import { SecretNamesReadability1796100300000 } from "../1796100300000-SecretNamesReadability";
import { NotificationBootstrap1796000000000 } from "../1796000000000-NotificationBootstrap";
import { NotificationSceneBindings1796000300000 } from "../1796000300000-NotificationSceneBindings";
import { NotificationConnections1796000200000 } from "../1796000200000-NotificationConnections";
import { NotificationSmsHooks1796000700000 } from "../1796000700000-NotificationSmsHooks";
import { AuthSecretCipher } from "../../system/client-auth/auth-secret-cipher";
import { insertIgnore } from "../schema/portable-data";

process.env.AUTH_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
const cipher = new AuthSecretCipher(Buffer.from(process.env.AUTH_SECRET_ENCRYPTION_KEY, "base64"));
const connectionId = "11111111-1111-4111-8111-111111111111";
const hookId = "22222222-2222-4222-8222-222222222222";
const dialects: Pick<ConnectionOptions, "type">[] = [{ type: "better-sqlite3" }];
if (process.env.SECRETS_TEST_POSTGRES_PORT) dialects.push({ type: "postgres" });
if (process.env.SECRETS_TEST_MYSQL_PORT) dialects.push({ type: "mysql" });

describe.each(dialects)("readable secret names on $type", ({ type }) => {
    const options = type === "better-sqlite3" ? { type, database: ":memory:" } : {
        type, host: "127.0.0.1", username: "mosaic_test", password: "fixture-only", database: "mosaic_test",
        port: Number(type === "postgres" ? process.env.SECRETS_TEST_POSTGRES_PORT : process.env.SECRETS_TEST_MYSQL_PORT),
    };
    const ph = (count: number) => Array.from({ length: count }, (_, index) => type === "postgres" ? `$${index + 1}` : "?").join(", ");

    it("renames automatic connection and hook secrets to readable names and preserves decrypted values", async () => {
        const connection = await createConnection({ ...options, name: randomUUID(), synchronize: false, entities: [] } as ConnectionOptions);
        const runner = connection.createQueryRunner();
        try {
            await resetDatabase(runner);
            await installLegacySchema(runner);
            const oldGroup = `message-connection-${connectionId}`;
            const oldHookGroup = `message-hook-${hookId}`;
            await query(runner, `INSERT INTO op_secret_group (name) VALUES (${ph(1)}), (${type === "postgres" ? "$2" : "?"})`, [oldGroup, oldHookGroup]);
            for (const [group, key, value] of [[oldGroup, "apiKey", "re_old_api"], [oldGroup, "accessKeyId", "AK_old"], [oldHookGroup, "signing", "whsec_old"]] as const) {
                await query(runner, `INSERT INTO op_secret (group_id, key_name, owner_type, owner_id) SELECT group_id, ?, ?, ? FROM op_secret_group WHERE name = ?`, [key, group.startsWith("message-connection") ? "message-connection" : "message-hook", group.startsWith("message-connection") ? connectionId : hookId, group]);
                const encrypted = cipher.encrypt({ [key]: value });
                await query(runner, `INSERT INTO op_secret_value (secret_id, env, version, encrypted_payload, iv, auth_tag) SELECT secret_id, 'default', 1, ?, ?, ? FROM op_secret WHERE key_name = ?`, [encrypted.encryptedPayload, encrypted.iv, encrypted.authTag, key]);
                await query(runner, `INSERT INTO op_secret_binding (owner_type, owner_id, field, env, group_name, key_name) VALUES (?, ?, ?, 'default', ?, ?)`, [group.startsWith("message-connection") ? "message-connection" : "message-hook", group.startsWith("message-connection") ? connectionId : hookId, key === "signing" ? "signing" : key, group, key]);
            }
            await query(runner, `INSERT INTO op_msg_connection (id, name, driver_key, environment, enabled, revision, settings_revision) VALUES (?, 'resend', 'resend', 'default', ${type === "postgres" ? "TRUE" : "1"}, 1, 1)`, [connectionId]);
            await query(runner, `INSERT INTO op_msg_hook (id, name, project_label, scene_key, enabled, legacy_login, revision) VALUES (?, 'Supabase', 'morphix-prod', 'supabase-sms-verification', ${type === "postgres" ? "TRUE" : "1"}, ${type === "postgres" ? "FALSE" : "0"}, 1)`, [hookId]);

            await new SecretNamesReadability1796100300000().up(runner);
            const secrets = await query(runner, `SELECT s.key_name, g.name AS group_name FROM op_secret s JOIN op_secret_group g ON g.group_id = s.group_id ORDER BY s.key_name`);
            expect(secrets).toEqual(expect.arrayContaining([
                { key_name: "RESEND_API_KEY", group_name: "messaging" },
                { key_name: "RESEND_ACCESS_KEY_ID", group_name: "messaging" },
                { key_name: "MORPHIX_PROD_SIGNING_SECRET", group_name: "messaging" },
            ]));
            expect(secrets.every(row => row.group_name !== oldGroup && row.group_name !== oldHookGroup)).toBe(true);
            const values = await query(runner, `SELECT s.key_name, v.encrypted_payload, v.iv, v.auth_tag FROM op_secret_value v JOIN op_secret s ON s.secret_id = v.secret_id`);
            for (const row of values) expect(cipher.decrypt({ encryptedPayload: row.encrypted_payload, iv: row.iv, authTag: row.auth_tag })[row.key_name]).toMatch(/^(re_old_api|AK_old|whsec_old)$/);
            const bindings = await query(runner, `SELECT field, group_name, key_name FROM op_secret_binding ORDER BY field`);
            expect(bindings).toEqual([
                { field: "accessKeyId", group_name: "messaging", key_name: "RESEND_ACCESS_KEY_ID" },
                { field: "apiKey", group_name: "messaging", key_name: "RESEND_API_KEY" },
                { field: "signing", group_name: "messaging", key_name: "MORPHIX_PROD_SIGNING_SECRET" },
            ]);
            // Idempotent rerun leaves names unchanged.
            await new SecretNamesReadability1796100300000().up(runner);
            expect(Number((await query(runner, `SELECT COUNT(*) AS n FROM op_secret`))[0].n)).toBe(3);
        } finally {
            await connection.close();
        }
    });

    it("refuses to start when an automatic secret cannot be decrypted", async () => {
        const connection = await createConnection({ ...options, name: randomUUID(), synchronize: false, entities: [] } as ConnectionOptions);
        const runner = connection.createQueryRunner();
        const prior = process.env.AUTH_SECRET_ENCRYPTION_KEY;
        try {
            await resetDatabase(runner);
            await installLegacySchema(runner);
            const group = `message-connection-${connectionId}`;
            await query(runner, `INSERT INTO op_secret_group (name) VALUES (${ph(1)})`, [group]);
            await query(runner, `INSERT INTO op_secret (group_id, key_name, owner_type, owner_id) SELECT group_id, 'apiKey', 'message-connection', ? FROM op_secret_group WHERE name = ?`, [connectionId, group]);
            const encrypted = cipher.encrypt({ apiKey: "re_old" });
            await query(runner, `INSERT INTO op_secret_value (secret_id, env, version, encrypted_payload, iv, auth_tag) SELECT secret_id, 'default', 1, ?, ?, ? FROM op_secret WHERE key_name = 'apiKey'`, [encrypted.encryptedPayload, encrypted.iv, encrypted.authTag]);
            process.env.AUTH_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
            await expect(new SecretNamesReadability1796100300000().up(runner)).rejects.toThrow(/decrypt|authenticate|AUTH_SECRET_ENCRYPTION_KEY/i);
            expect((await runner.getTable("op_secret")).findColumnByName("key_name")).toBeDefined();
            expect((await query(runner, `SELECT key_name FROM op_secret`))[0].key_name).toBe("apiKey");
        } finally {
            if (prior === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY; else process.env.AUTH_SECRET_ENCRYPTION_KEY = prior;
            await connection.close();
        }
    });
});


/** 清空测试数据库中的消息中心与密钥表。 */
async function resetDatabase(runner: import("typeorm").QueryRunner) {
    const type = runner.connection.options.type;
    const tables = type === "postgres"
        ? (await query(runner, `SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map((row: any) => row.tablename)
        : type === "mysql"
            ? (await query(runner, `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()`)).map((row: any) => row.name ?? row.TABLE_NAME)
            : (await query(runner, `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)).map((row: any) => row.name);
    if (type === "mysql") await query(runner, `SET FOREIGN_KEY_CHECKS = 0`);
    for (const table of tables) {
        if (type === "postgres") await query(runner, `DROP TABLE IF EXISTS "${table}" CASCADE`);
        else await query(runner, `DROP TABLE IF EXISTS \`${table}\``);
    }
    if (type === "mysql") await query(runner, `SET FOREIGN_KEY_CHECKS = 1`);
}

async function installLegacySchema(runner: import("typeorm").QueryRunner) {
    for (const migration of [new SecretsManagement1793200000000(), new SecretEnvironments1795200000000(), new SecretBindings1796100000000(), new SecretReferencesByName1796100200000(), new NotificationBootstrap1796000000000(), new NotificationSceneBindings1796000300000(), new NotificationConnections1796000200000(), new NotificationSmsHooks1796000700000()]) await migration.up(runner);
}


/** 方言占位符：PostgreSQL 使用 $n，其他数据库使用 ?。 */
function query(runner: import("typeorm").QueryRunner, text: string, params: unknown[] = []) {
    if (runner.connection.options.type !== "postgres") return runner.query(text, params);
    let index = 0;
    return runner.query(text.replace(/\?/g, () => `$${++index}`), params);
}
