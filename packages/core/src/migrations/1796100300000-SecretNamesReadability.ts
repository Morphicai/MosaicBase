import { MigrationInterface, QueryRunner } from "typeorm";
import { AuthSecretCipher, readAuthSecretEncryptionKey } from "../system/client-auth/auth-secret-cipher";
import { findByFields, insertIgnore, updateBy } from "./schema/portable-data";

/**
 * 把早期自动命名的密钥（`message-connection-<uuid>/apiKey`、`message-hook-<uuid>/signing`）
 * 改成可读的 `分组/键名` 并同步绑定。迁移只处理这些明确的自动分组，已人工命名的键不动。
 * 值本身按新键名重新加密，缺 AUTH_SECRET_ENCRYPTION_KEY 时中止启动。
 */
const AUTO_GROUP = /^message-(connection|hook)-([a-f0-9-]{36})$/;

type Row = Record<string, any>;

export class SecretNamesReadability1796100300000 implements MigrationInterface {
    name = "SecretNamesReadability1796100300000";

    async up(runner: QueryRunner): Promise<void> {
        let cipher: AuthSecretCipher | undefined;
        const cipherFor = () => {
            if (!cipher) cipher = new AuthSecretCipher(readAuthSecretEncryptionKey(process.env.AUTH_SECRET_ENCRYPTION_KEY));
            return cipher;
        };
        const groups = new Map((await select(runner, "SELECT group_id, name FROM op_secret_group") as Row[]).map(row => [String(row.group_id), String(row.name)]));
        const connections = new Map((await select(runner, "SELECT id, driver_key FROM op_msg_connection") as Row[]).map(row => [String(row.id), String(row.driver_key)]));
        const hooks = new Map((await select(runner, "SELECT id, name, project_label FROM op_msg_hook") as Row[]).map(row => [String(row.id), row]));
        const owned = await select(runner, "SELECT * FROM op_secret WHERE owner_type IS NOT NULL") as Row[];
        const bindings = await select(runner, "SELECT binding_id, owner_type, owner_id, field, group_name, key_name FROM op_secret_binding") as Row[];

        for (const secret of owned) {
            const oldGroup = groups.get(String(secret.group_id)) ?? "";
            const match = AUTO_GROUP.exec(oldGroup);
            if (!match) continue; // 人工命名或已完成迁移
            const ownerType = String(secret.owner_type);
            const ownerId = String(secret.owner_id);
            const related = bindings.filter(binding => binding.owner_type === ownerType && binding.owner_id === ownerId && binding.group_name === oldGroup && binding.key_name === secret.key_name);
            const field = related[0]?.field ?? String(secret.key_name);
            const targetGroup = match[1] === "connection" || match[1] === "hook" ? "messaging" : ownerType;
            const driver = connections.get(ownerId);
            const targetKey = suggestedName(driver, field, hooks.get(ownerId), match[1]);
            const targetGroupId = await ensureGroup(runner, targetGroup);
            const finalKey = await availableKey(runner, targetGroupId, targetKey, String(secret.secret_id));

            const targetSecret = await findByFields(runner, "op_secret", { group_id: targetGroupId, key_name: finalKey });
            if (targetSecret && String(targetSecret.secret_id) !== String(secret.secret_id)) throw new Error(`Secret naming migration: ${targetGroup}/${finalKey} already belongs to another resource.`);

            // Re-encrypt every environment version with the new payload key, preserving version and active flags.
            const values = await select(runner, "SELECT value_id, encrypted_payload, iv, auth_tag FROM op_secret_value WHERE secret_id = ?", [secret.secret_id]);
            for (const value of values) {
                const plain = cipherFor().decrypt({ encryptedPayload: value.encrypted_payload, iv: value.iv, authTag: value.auth_tag });
                const plaintext = plain[String(secret.key_name)];
                if (typeof plaintext !== "string") throw new Error(`Secret naming migration: cannot decrypt ${oldGroup}/${secret.key_name}.`);
                const encrypted = cipherFor().encrypt({ [finalKey]: plaintext });
                await updateBy(runner, "op_secret_value", "value_id", value.value_id, { encrypted_payload: encrypted.encryptedPayload, iv: encrypted.iv, auth_tag: encrypted.authTag });
            }
            await updateBy(runner, "op_secret", "secret_id", secret.secret_id, { group_id: targetGroupId, key_name: finalKey });
            for (const binding of related) {
                await updateBy(runner, "op_secret_binding", "binding_id", binding.binding_id, { group_name: targetGroup, key_name: finalKey });
            }
        }
    }

    async down(_runner: QueryRunner): Promise<void> {
        // 名称迁移不回滚：回滚镜像时保留新名称，旧名称由升级前备份恢复。
    }
}

async function select(runner: QueryRunner, text: string, params: unknown[] = []): Promise<Row[]> {
    return runner.query(sql(runner, text), params);
}

function sql(runner: QueryRunner, text: string): string {
    if (runner.connection.options.type !== "postgres") return text;
    let index = 0;
    return text.replace(/\?/g, () => `$${++index}`);
}

async function ensureGroup(runner: QueryRunner, name: string): Promise<string> {
    await insertIgnore(runner, "op_secret_group", { name, description: "auto-created by platform SPI" });
    const group = await findByFields(runner, "op_secret_group", { name });
    if (!group) throw new Error(`Secret naming migration: could not create group ${name}.`);
    return String(group.group_id);
}

async function availableKey(runner: QueryRunner, groupId: string, base: string, currentSecretId: string): Promise<string> {
    for (let index = 1; index < 100; index++) {
        const key = index === 1 ? base : `${base}_${index}`;
        const existing = await findByFields(runner, "op_secret", { group_id: groupId, key_name: key });
        if (!existing || String(existing.secret_id) === currentSecretId) return key;
    }
    throw new Error(`Secret naming migration: could not find an available key for ${base}.`);
}

function suggestedName(driver: string | undefined, field: string, hook: Row | undefined, kind: string): string {
    const base = driver ? `${driver}_${field}` : kind === "hook" ? `${hook?.project_label || hook?.name || "SUPABASE_SMS_HOOK"}_SIGNING_SECRET` : field;
    const normalized = String(base).replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return (/^[A-Z]/.test(normalized) ? normalized : "MESSAGING_SECRET").slice(0, 64);
}
