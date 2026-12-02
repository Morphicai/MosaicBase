import "reflect-metadata";
import { randomBytes } from "node:crypto";
import { ConnectionOptions, createConnection } from "typeorm";
import { SecretsManagement1793200000000 } from "../1793200000000-SecretsManagement";
import { SecretEnvironments1795200000000 } from "../1795200000000-SecretEnvironments";
import { SecretBindings1796100000000 } from "../1796100000000-SecretBindings";
import { NotificationBootstrap1796000000000 } from "../1796000000000-NotificationBootstrap";
import { NotificationSceneBindings1796000300000 } from "../1796000300000-NotificationSceneBindings";
import { NotificationConnections1796000200000 } from "../1796000200000-NotificationConnections";
import { NotificationSmsHooks1796000700000 } from "../1796000700000-NotificationSmsHooks";
import { SecretBindingsMessageMigration1796100100000 } from "../1796100100000-SecretBindingsMessageMigration";
import { AuthSecretCipher } from "../../system/client-auth/auth-secret-cipher";
import { insertIgnore } from "../schema/portable-data";

process.env.AUTH_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
const cipher = new AuthSecretCipher(Buffer.from(process.env.AUTH_SECRET_ENCRYPTION_KEY, "base64"));

const dialects: Pick<ConnectionOptions, "type">[] = [{ type: "better-sqlite3" }];
if (process.env.SECRETS_TEST_POSTGRES_PORT) dialects.push({ type: "postgres" });
if (process.env.SECRETS_TEST_MYSQL_PORT) dialects.push({ type: "mysql" });

const connectionId = "11111111-1111-4111-8111-111111111111";
const hookId = "22222222-2222-4222-8222-222222222222";
const credentialRef = `message-connection-${connectionId}/credentials_${"a".repeat(32)}`;
const receiptRef = `message-connection-${connectionId}/receipt_${"b".repeat(32)}`;
const hookRef = `message-hook-${hookId}/signing_${"c".repeat(32)}`;

describe.each(dialects)("message credential migration on $type", ({ type }) => {
    /** 顺序替换占位符：PostgreSQL 用 $n，其余方言用 ?。 */
    function sql(text: string) {
        if (type !== "postgres") return text;
        let index = 0;
        return text.replace(/\?/g, () => `$${++index}`);
    }
    const run = (text: string, params: unknown[] = []) => runner0.query(sql(text), params);
    const bool = (value: boolean) => type === "postgres" ? (value ? "TRUE" : "FALSE") : value ? "1" : "0";
    let runner0: import("typeorm").QueryRunner;

    /** 旧形态：连接与 Hook 把"选择 JSON"写在一条保留分组的密钥里，表中只存 `分组/键` 引用。 */
    async function seedLegacy(runner: import("typeorm").QueryRunner): Promise<string> {
        runner0 = runner;
        await run(`INSERT INTO op_secret_environment (name, label) VALUES ('staging', 'Staging')`);
        // The shared secret is referenced by id inside the legacy selection, so it is created first.
        await writeLegacySecret(runner, "twilio", "PROD_SECRET", "staging", { PROD_SECRET: "sk_shared" });
        const shared = await run(`SELECT secret_id FROM op_secret WHERE key_name = 'PROD_SECRET'`) as Array<{ secret_id: string | number }>;
        const sharedId = String(shared[0].secret_id);
        const secrets: [string, string, string, Record<string, string>][] = [
            ["message-connection-" + connectionId, credentialRef.split("/")[1], "staging", { apiKeySid: "AC_literal", apiKeySecret: { secretId: sharedId } } as never],
            ["message-connection-" + connectionId, receiptRef.split("/")[1], "staging", { signingSecret: "whsec_literal" }],
            ["message-hook-" + hookId, hookRef.split("/")[1], "default", { signingSecret: "whsec_hook" }],
        ];
        for (const [group, key, env, payload] of secrets) await writeLegacySecret(runner, group, key, env, payload);
        await run(`INSERT INTO op_msg_connection (id, name, driver_key, environment, enabled, revision, settings_revision, credential_ref, receipt_credential_ref) VALUES (?, 'twilio-prod', 'twilio', 'staging', ${bool(true)}, 1, 1, ?, ?)`, [connectionId, credentialRef, receiptRef]);
        await run(`INSERT INTO op_msg_connection_settings (connection_id, revision, settings_json, purposes_json) VALUES (?, 1, '{}', '["business"]')`, [connectionId]);
        await run(`INSERT INTO op_msg_hook (id, name, project_label, scene_key, enabled, legacy_login, secret_ref, revision) VALUES (?, 'hook', 'project', 'supabase-sms-verification', ${bool(true)}, ${bool(false)}, ?, 1)`, [hookId, hookRef]);
        return sharedId;
    }

    const options = type === "better-sqlite3" ? { type, database: ":memory:" } : {
        type, host: "127.0.0.1", username: "mosaic_test", password: "fixture-only", database: "mosaic_test",
        port: Number(type === "postgres" ? process.env.SECRETS_TEST_POSTGRES_PORT : process.env.SECRETS_TEST_MYSQL_PORT),
    };

    it("moves connection and hook credentials into per-field bindings and drops the legacy columns", async () => {
        const connection = await createConnection({ ...options, name: random(), synchronize: false, entities: [] } as ConnectionOptions);
        const runner = connection.createQueryRunner();
        try {
            await resetDatabase(runner);
            await installLegacySchema(runner);
            const sharedId = await seedLegacy(runner);

            await new SecretBindingsMessageMigration1796100100000().up(runner);

            const bindings = (await runner.query(`SELECT owner_type, owner_id, field, env, secret_id FROM op_secret_binding`) as Array<Record<string, any>>)
                .sort((a, b) => `${a.owner_type}${a.field}`.localeCompare(`${b.owner_type}${b.field}`));
            expect(bindings.map(b => [b.owner_type, b.owner_id, b.field, b.env])).toEqual([
                ["message-connection", connectionId, "apiKeySecret", "staging"],
                ["message-connection", connectionId, "apiKeySid", "staging"],
                ["message-connection", connectionId, "signingSecret", "staging"],
                ["message-hook", hookId, "signing", "default"],
            ]);
            const byField = new Map(bindings.map(b => [b.owner_type + ":" + b.field, String(b.secret_id)]));
            expect(byField.get("message-connection:apiKeySecret")).toBe(sharedId);
            expect(sharedId).toMatch(/^[1-9]\d*$/);

            // Literal values became resource-private named secrets that decrypt to the original plaintext.
            const owned = await runner.query(`SELECT s.secret_id, s.key_name, s.owner_type, s.owner_id, v.env, v.encrypted_payload, v.iv, v.auth_tag FROM op_secret s JOIN op_secret_value v ON v.secret_id = s.secret_id WHERE s.owner_type IS NOT NULL`) as Array<Record<string, any>>;
            owned.sort((a, b) => String(a.key_name).localeCompare(String(b.key_name)));
            expect(owned.map(row => [row.key_name, row.owner_type, row.env])).toEqual([["apiKeySid", "message-connection", "staging"], ["signing", "message-hook", "default"], ["signingSecret", "message-connection", "staging"]]);
            for (const row of owned) expect(cipher.decrypt({ encryptedPayload: row.encrypted_payload, iv: row.iv, authTag: row.auth_tag })[row.key_name]).toBe({ apiKeySid: "AC_literal", signing: "whsec_hook", signingSecret: "whsec_literal" }[row.key_name]);

            // The legacy selection blobs are gone; the shared secret is untouched.
            const keys = (await runner.query(`SELECT key_name FROM op_secret`) as Array<Record<string, any>>).map(row => String(row.key_name));
            expect(keys.filter(key => /^(credentials|receipt|signing)_[a-f0-9]{32}$/.test(key))).toEqual([]);
            expect(await runner.query(`SELECT key_name FROM op_secret WHERE key_name = 'PROD_SECRET'`)).toHaveLength(1);
            expect((await runner.getTable("op_msg_connection")).findColumnByName("credential_ref")).toBeUndefined();
            expect((await runner.getTable("op_msg_connection")).findColumnByName("receipt_credential_ref")).toBeUndefined();
            expect((await runner.getTable("op_msg_hook")).findColumnByName("secret_ref")).toBeUndefined();
        } finally {
            await connection.close();
        }
    });

    it("refuses to start when existing secrets cannot be decrypted, keeping the legacy columns", async () => {
        const connection = await createConnection({ ...options, name: random(), synchronize: false, entities: [] } as ConnectionOptions);
        const runner = connection.createQueryRunner();
        const prior = process.env.AUTH_SECRET_ENCRYPTION_KEY;
        try {
            await resetDatabase(runner);
            await installLegacySchema(runner);
            await seedLegacy(runner);
            process.env.AUTH_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");
            await expect(new SecretBindingsMessageMigration1796100100000().up(runner)).rejects.toThrow(/AUTH_SECRET_ENCRYPTION_KEY|decrypt|auth tag|unable to authenticate/i);
            expect((await runner.getTable("op_msg_connection")).findColumnByName("credential_ref")).toBeDefined();
            expect(String((await runner.query(`SELECT COUNT(*) AS n FROM op_secret_binding`) as Array<Record<string, any>>)[0].n)).toBe("0");
        } finally {
            if (prior === undefined) delete process.env.AUTH_SECRET_ENCRYPTION_KEY; else process.env.AUTH_SECRET_ENCRYPTION_KEY = prior;
            await connection.close();
        }
    });
});

function random() { return Math.random().toString(36).slice(2); }

async function writeLegacySecret(runner: import("typeorm").QueryRunner, group: string, key: string, env: string, payload: Record<string, string>) {
    await insertIgnore(runner, "op_secret_group", { name: group });
    await runner.query(`INSERT INTO op_secret (group_id, key_name) SELECT group_id, ? FROM op_secret_group WHERE name = ?`.replace("?", runner.connection.options.type === "postgres" ? "$1" : "?").replace("?", runner.connection.options.type === "postgres" ? "$2" : "?"), [key, group]);
    const e = cipher.encrypt({ [key]: JSON.stringify(payload) });
    const pg = runner.connection.options.type === "postgres";
    await runner.query(`INSERT INTO op_secret_value (secret_id, env, version, encrypted_payload, iv, auth_tag) SELECT secret_id, ${pg ? "$1" : "?"}, 1, ${pg ? "$2" : "?"}, ${pg ? "$3" : "?"}, ${pg ? "$4" : "?"} FROM op_secret WHERE key_name = ${pg ? "$5" : "?"}`,
        [env, e.encryptedPayload, e.iv, e.authTag, key]);
}

/** 旧形态的完整表结构：密钥表 + 消息表（含 op_msg_scene，Hook 外键依赖它）。 */
async function installLegacySchema(runner: import("typeorm").QueryRunner) {
    await new SecretsManagement1793200000000().up(runner);
    await new SecretEnvironments1795200000000().up(runner);
    await new SecretBindings1796100000000().up(runner);
    await new NotificationBootstrap1796000000000().up(runner);
    await new NotificationSceneBindings1796000300000().up(runner);
    await new NotificationConnections1796000200000().up(runner);
    await new NotificationSmsHooks1796000700000().up(runner);
}

/** 共享的服务器数据库跨运行保留表；按方言清空全部表。 */
async function resetDatabase(runner: import("typeorm").QueryRunner) {
    const type = runner.connection.options.type;
    const tables = type === "postgres"
        ? (await runner.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public'`)).map((row: any) => row.tablename)
        : type === "mysql"
            ? (await runner.query(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()`)).map((row: any) => row.name ?? row.TABLE_NAME)
            : (await runner.query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)).map((row: any) => row.name);
    if (type === "mysql") await runner.query(`SET FOREIGN_KEY_CHECKS = 0`);
    for (const table of tables) {
        if (type === "postgres") await runner.query(`DROP TABLE IF EXISTS "${table}" CASCADE`);
        else await runner.query(`DROP TABLE IF EXISTS \`${table}\``);
    }
    if (type === "mysql") await runner.query(`SET FOREIGN_KEY_CHECKS = 1`);
}
