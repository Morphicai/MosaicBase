import { MigrationInterface, QueryRunner, Table, TableIndex } from "typeorm";
import { DefaultNamingStrategy } from "typeorm/naming-strategy/DefaultNamingStrategy";
import { AuthSecretCipher, readAuthSecretEncryptionKey } from "../system/client-auth/auth-secret-cipher";
import { applicationSecretLocation } from "../system/deploy/apps/application-secret";
import { findByFields, insertIgnore, selectAll } from "./schema/portable-data";

const table = "op_application_secret_enrollment";

export class ApplicationSecretEnrollment1797700000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.createTable(new Table({ name: table, columns: [
            { name: "id", type: "varchar", length: "36", isPrimary: true },
            { name: "ticket_digest", type: "varchar", length: "64" },
            { name: "app_id", type: "bigint" },
            { name: "env_name", type: "varchar", length: "64" },
            { name: "env_key", type: "varchar", length: "64" },
            { name: "actor_id", type: "varchar", length: "64" },
            { name: "manifest_digest", type: "varchar", length: "64" },
            { name: "value_revision", type: "varchar", length: "20", isNullable: true },
            { name: "expires_at", type: "bigint" },
            { name: "completed_at", type: "bigint", isNullable: true },
        ] }), true);
        const name = new DefaultNamingStrategy().indexName(table, ["ticket_digest"]);
        if (!(await runner.getTable(table))?.indices.some(index => index.name === name))
            await runner.createIndex(table, new TableIndex({ name, columnNames: ["ticket_digest"], isUnique: true }));
        await migrateUnambiguousValues(runner);
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropTable(table, true);
        // Preserve application-owned encrypted data, including values written after the migration.
    }
}

async function migrateUnambiguousValues(runner: QueryRunner): Promise<void> {
    const legacy = await findByFields(runner, "op_secret_group", { name: "deploy-env" });
    if (!legacy) return;
    const candidates = new Map<string, { app: Record<string, any>; key: string; envs: string[] }[]>();
    for (const app of await selectAll(runner, "op_deployable_app")) {
        const manifest = JSON.parse(app.manifest_json);
        for (const [key, entry] of Object.entries(manifest.env ?? {})) {
            if ((entry as { kind?: string })?.kind !== "secret") continue;
            const legacyKey = `SEC_${String(app.name).replace(/-/g, "_").toUpperCase()}_${key}`;
            // Compare under case-insensitive storage semantics as well.
            const index = legacyKey.toUpperCase();
            const entries = candidates.get(index) ?? [];
            entries.push({ app, key, envs: Object.keys(manifest.domains ?? {}) });
            candidates.set(index, entries);
        }
    }
    let cipher: AuthSecretCipher | undefined;
    for (const [legacyKey, entries] of candidates) {
        if (entries.length !== 1) continue;
        const { app, key, envs } = entries[0];
        const exactLegacyKey = `SEC_${String(app.name).replace(/-/g, "_").toUpperCase()}_${key}`;
        if (legacyKey.length > 64) continue;
        const old = await findByFields(runner, "op_secret", { group_id: legacy.group_id, key_name: exactLegacyKey });
        if (!old || old.key_name !== exactLegacyKey || old.owner_type || old.note !== "auto-created by platform SPI"
            || !(new Date(old.created_at).getTime() > new Date(app.created_at).getTime())) continue;
        for (const env of envs) {
            const value = await findByFields(runner, "op_secret_value", {
                secret_id: old.secret_id, env, is_active: runner.connection.options.type === "postgres" ? true : 1,
            });
            if (!value || value.created_by !== `deploy-secret-fill:${app.name}:${key}` ||
                !(new Date(value.created_at).getTime() >= new Date(old.created_at).getTime())) continue;
            const { ref, caller, owner } = applicationSecretLocation(app.app_id, key);
            const [groupName, storedKey] = ref.split("/");
            await insertIgnore(runner, "op_secret_group", { name: groupName, created_by: caller, description: "auto-created by platform SPI" });
            const group = await findByFields(runner, "op_secret_group", { name: groupName });
            if (!group || group.created_by !== caller) continue;
            await insertIgnore(runner, "op_secret", { group_id: group.group_id, key_name: storedKey,
                owner_type: owner.type, owner_id: owner.id, note: "auto-created by platform SPI" });
            const secret = await findByFields(runner, "op_secret", { group_id: group.group_id, key_name: storedKey });
            if (!secret || secret.owner_type !== owner.type || String(secret.owner_id) !== owner.id) continue;
            if (await findByFields(runner, "op_secret_value", { secret_id: secret.secret_id, env, is_active: runner.connection.options.type === "postgres" ? true : 1 })) continue;
            cipher ??= new AuthSecretCipher(readAuthSecretEncryptionKey(process.env.AUTH_SECRET_ENCRYPTION_KEY));
            const clear = cipher.decrypt({ encryptedPayload: value.encrypted_payload, iv: value.iv, authTag: value.auth_tag });
            if (!Object.hasOwn(clear, exactLegacyKey)) continue;
            const encrypted = cipher.encrypt({ [storedKey]: clear[exactLegacyKey] });
            await insertIgnore(runner, "op_secret_value", { secret_id: secret.secret_id, env, version: 1,
                encrypted_payload: encrypted.encryptedPayload, iv: encrypted.iv, auth_tag: encrypted.authTag,
                key_version: 1, is_active: true, created_by: "application-secret-migration" });
        }
    }
}
