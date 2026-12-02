import { MigrationInterface, QueryRunner } from "typeorm";
import { AuthSecretCipher, readAuthSecretEncryptionKey } from "../system/client-auth/auth-secret-cipher";
import { insertIgnore, dropPortableColumn, findByFields, deleteBy, updateBy } from "./schema/portable-data";

/**
 * 把消息中心的旧凭据引用迁入通用绑定（secret-field-bindings）：
 *   op_msg_connection.credential_ref / receipt_credential_ref → op_secret_binding（每个驱动字段一行）
 *   op_msg_hook.secret_ref                                       → op_secret_binding（字段 `signing`）
 * 旧引用指向一条"选择 JSON"密钥：字面值 → 在资源专用分组生成命名密钥（带归属列）并绑定；
 * `{secretId}` → 直接绑定到该共享密钥。迁移完成后删除旧的 JSON 密钥与旧列。
 * 需要能解密旧值：缺 AUTH_SECRET_ENCRYPTION_KEY 时以明确错误中止启动，不静默丢凭据。
 */
const CONNECTION_GROUP = /^message-connection-([a-f0-9-]{36})\/(credentials|receipt)_([a-f0-9]{32})$/;
const HOOK_GROUP = /^message-hook-([a-f0-9-]{36})\/signing_([a-f0-9]{32})$/;

type Selection = Record<string, string | { secretId: string }>;

export class SecretBindingsMessageMigration1796100100000 implements MigrationInterface {
    name = "SecretBindingsMessageMigration1796100100000";

    async up(runner: QueryRunner): Promise<void> {
        let cipher: AuthSecretCipher | undefined;
        const cipherFor = () => {
            if (!cipher) {
                let key: Buffer;
                try { key = readAuthSecretEncryptionKey(process.env.AUTH_SECRET_ENCRYPTION_KEY); }
                catch { throw new Error("Message credential migration needs AUTH_SECRET_ENCRYPTION_KEY to read existing connection and hook secrets; restore the key this instance was installed with and start again."); }
                cipher = new AuthSecretCipher(key);
            }
            return cipher;
        };

        /** 读取旧"选择 JSON"密钥在某个环境的明文并解析为逐字段选择。 */
        const readSelection = async (ref: string, env: string, purpose: "credentials" | "receipt"): Promise<Selection> => {
            const [groupName, keyName] = ref.split("/");
            const secret = await findByFields(runner, "op_secret", { key_name: keyName, group_id: await groupId(runner, groupName) });
            if (!secret) throw new Error(`Message credential migration: secret ${groupName}/${keyName} is missing.`);
            const value = await activeValue(runner, secret.secret_id, env);
            if (!value) return {}; // 该环境从未写入：视为未配置
            const payload = cipherFor().decrypt({ encryptedPayload: value.encrypted_payload, iv: value.iv, authTag: value.auth_tag });
            const plain = payload[keyName];
            if (purpose === "receipt" && !plain.startsWith("{")) return { signingSecret: plain };
            const parsed = JSON.parse(plain) as Selection;
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`Message credential migration: ${ref} does not hold a selection.`);
            return parsed;
        };

        const connections = (await runner.query(
            `SELECT id, environment, credential_ref, receipt_credential_ref FROM op_msg_connection WHERE credential_ref IS NOT NULL OR receipt_credential_ref IS NOT NULL`,
        )) as Array<{ id: string; environment: string; credential_ref: string | null; receipt_credential_ref: string | null }>;
        for (const connection of connections) {
            for (const [purpose, ref] of [["credentials", connection.credential_ref], ["receipt", connection.receipt_credential_ref]] as const) {
                if (!ref) continue;
                const match = CONNECTION_GROUP.exec(ref);
                if (!match || match[1] !== connection.id) throw new Error(`Message credential migration: connection ${connection.id} has an unexpected ${purpose} reference.`);
                const selection = await readSelection(ref, connection.environment, purpose);
                await migrateSelection(runner, cipherFor, { type: "message-connection", id: connection.id }, `message-connection-${connection.id}`, selection, connection.environment);
                await forgetSecret(runner, ref);
            }
        }

        const hooks = (await runner.query(`SELECT id, secret_ref FROM op_msg_hook WHERE secret_ref IS NOT NULL`)) as Array<{ id: string; secret_ref: string }>;
        for (const hook of hooks) {
            const match = HOOK_GROUP.exec(hook.secret_ref);
            if (!match || match[1] !== hook.id) throw new Error(`Message credential migration: hook ${hook.id} has an unexpected signing secret reference.`);
            const selection = await readSelection(hook.secret_ref, "default", "receipt");
            const value = selection.signingSecret;
            if (typeof value !== "string") throw new Error(`Message credential migration: hook ${hook.id} signing secret is not a literal.`);
            await migrateSelection(runner, cipherFor, { type: "message-hook", id: hook.id }, `message-hook-${hook.id}`, { signing: value }, "default");
            await forgetSecret(runner, hook.secret_ref);
        }

        await dropPortableColumn(runner, "op_msg_connection", "credential_ref");
        await dropPortableColumn(runner, "op_msg_connection", "receipt_credential_ref");
        await dropPortableColumn(runner, "op_msg_hook", "secret_ref");
    }

    async down(runner: QueryRunner): Promise<void> {
        // 绑定表是新增的事实源，旧列不再恢复；回滚镜像时绑定数据保留。
        for (const [table, column, type] of [["op_msg_connection", "credential_ref", "varchar(128)"], ["op_msg_connection", "receipt_credential_ref", "varchar(128)"], ["op_msg_hook", "secret_ref", "varchar(128)"]] as const) {
            if (!(await runner.hasColumn(table, column))) await runner.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${type} NULL`);
        }
    }
}

async function groupId(runner: QueryRunner, name: string): Promise<string> {
    const group = await findByFields(runner, "op_secret_group", { name });
    if (!group) throw new Error(`Message credential migration: secret group ${name} is missing.`);
    return group.group_id;
}

/** 逐字段迁移：字面值生成资源专用命名密钥并绑定；引用直接绑定。 */
async function migrateSelection(runner: QueryRunner, cipherFor: () => AuthSecretCipher, owner: { type: string; id: string }, group: string, selection: Selection, env: string) {
    for (const [field, value] of Object.entries(selection)) {
        let secretId: string;
        if (typeof value === "string") {
            await insertIgnore(runner, "op_secret_group", { name: group, description: "auto-created by platform SPI" });
            const gid = await groupId(runner, group);
            await insertIgnore(runner, "op_secret", { group_id: gid, key_name: field, note: "auto-created by platform SPI", owner_type: owner.type, owner_id: owner.id });
            const secret = await findByFields(runner, "op_secret", { group_id: gid, key_name: field });
            if (!secret) throw new Error(`Message credential migration: could not create ${group}/${field}.`);
            // 已存在的共享键不可被接管；这里只会出现在重复执行时，保持幂等。
            if (secret.owner_type && (secret.owner_type !== owner.type || secret.owner_id !== owner.id)) throw new Error(`Message credential migration: ${group}/${field} belongs to another resource.`);
            if (!secret.owner_type) await updateBy(runner, "op_secret", "secret_id", secret.secret_id, { owner_type: owner.type, owner_id: owner.id });
            const encrypted = cipherFor().encrypt({ [field]: value });
            const active = await activeValue(runner, secret.secret_id, env);
            const version = active ? Number(active.version) + 1 : 1;
            if (active) await updateBy(runner, "op_secret_value", "value_id", active.value_id, { is_active: 0 });
            await insertIgnore(runner, "op_secret_value", {
                secret_id: secret.secret_id, env, version, encrypted_payload: encrypted.encryptedPayload, iv: encrypted.iv, auth_tag: encrypted.authTag,
                key_version: 1, is_active: true, created_by: `migrator:${owner.type}`,
            });
            secretId = String(secret.secret_id);
        } else {
            if (!/^[1-9]\d{0,18}$/.test(String(value.secretId))) throw new Error(`Message credential migration: ${group}/${field} holds an invalid secret reference.`);
            secretId = String(value.secretId);
        }
        await insertIgnore(runner, "op_secret_binding", { owner_type: owner.type, owner_id: owner.id, field, env, secret_id: secretId, created_by: "migration" });
    }
}

/** 删除旧的"选择 JSON"密钥及其全部环境版本。 */
async function forgetSecret(runner: QueryRunner, ref: string) {
    const [groupName, keyName] = ref.split("/");
    const gid = await groupId(runner, groupName);
    const secret = await findByFields(runner, "op_secret", { group_id: gid, key_name: keyName });
    if (!secret) return;
    await deleteBy(runner, "op_secret_value", "secret_id", secret.secret_id);
    await deleteBy(runner, "op_secret", "secret_id", secret.secret_id);
}

/** 当前生效版本；布尔字面量按方言书写（PostgreSQL 为 TRUE，SQLite/MySQL 为 1）。 */
async function activeValue(runner: QueryRunner, secretId: string, env: string) {
    const literal = runner.connection.options.type === "postgres" ? "TRUE" : "1";
    const rows = await runner.query(
        `SELECT * FROM op_secret_value WHERE secret_id = ? AND env = ? AND is_active = ${literal} LIMIT 1`.replace("?", runner.connection.options.type === "postgres" ? "$1" : "?").replace("?", runner.connection.options.type === "postgres" ? "$2" : "?"),
        [secretId, env],
    );
    return rows[0] as Record<string, any> | undefined;
}
