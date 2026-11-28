import { MigrationInterface, QueryRunner } from "typeorm";
import { findBy, selectAll, updateBy } from "./schema/portable-data";

/**
 * Move historical display-oriented identifiers to canonical product keys.
 * Every relationship points at generated IDs, so no binding, identity or
 * session row needs to be rewritten.
 */
export class CanonicalDefaultClientAuthKeys1733370000000 implements MigrationInterface {
    name = "CanonicalDefaultClientAuthKeys1733370000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await renameUniqueKey(queryRunner, "op_auth_identity_domain", "domain_key", "legacy-client-users", "default-client-users");
        await renameUniqueKey(queryRunner, "op_auth_realm", "realm_key", "legacy-client", "default-client");
        await renameUniqueKey(queryRunner, "op_auth_connection", "connection_key", "legacy-local-password", "username-password");

        // A fresh migration history includes the historical local-password
        // baseline. With no C-end users yet it becomes a visible, disabled
        // optional built-in method rather than a mandatory login surface.
        const rows = await queryRunner.query("SELECT 1 AS present FROM op_biz_client_user LIMIT 1");
        if (rows.length === 0) {
            const connection = await findBy(queryRunner, "op_auth_connection", "connection_key", "username-password");
            if (!connection) return;
            await updateBy(queryRunner, "op_auth_connection", "connection_key", "username-password", { enabled: false });
            for (const binding of await selectAll(queryRunner, "op_auth_realm_connection")) {
                if (String(binding.connection_id) === String(connection.connection_id)) {
                    await updateBy(queryRunner, "op_auth_realm_connection", "realm_connection_id", binding.realm_connection_id, { enabled: false, is_default: false });
                }
            }
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await renameUniqueKey(queryRunner, "op_auth_connection", "connection_key", "username-password", "legacy-local-password");
        await renameUniqueKey(queryRunner, "op_auth_realm", "realm_key", "default-client", "legacy-client");
        await renameUniqueKey(queryRunner, "op_auth_identity_domain", "domain_key", "default-client-users", "legacy-client-users");
    }
}

async function renameUniqueKey(queryRunner: QueryRunner, table: string, column: string, legacyKey: string, canonicalKey: string): Promise<void> {
    const legacy = await findBy(queryRunner, table, column, legacyKey);
    if (!legacy) return;
    const canonical = await findBy(queryRunner, table, column, canonicalKey);
    // A local SQLite installation may have both keys from earlier development
    // paths. Preserve both rows and their references; never infer a merge.
    if (canonical) return;
    await updateBy(queryRunner, table, column, legacyKey, { [column]: canonicalKey });
}
