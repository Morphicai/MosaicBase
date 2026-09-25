import { MigrationInterface, QueryRunner } from "typeorm";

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
        const rows = await queryRunner.query("SELECT COUNT(*) AS count FROM `op_biz_client_user`") as Array<{ count: number | string }>;
        if (Number(rows[0]?.count || 0) === 0) {
            await queryRunner.query("UPDATE `op_auth_connection` SET `enabled` = 0 WHERE `connection_key` = 'username-password'");
            await queryRunner.query("UPDATE `op_auth_realm_connection` rc INNER JOIN `op_auth_connection` c ON c.`connection_id` = rc.`connection_id` SET rc.`enabled` = 0, rc.`is_default` = 0 WHERE c.`connection_key` = 'username-password'");
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await renameUniqueKey(queryRunner, "op_auth_connection", "connection_key", "username-password", "legacy-local-password");
        await renameUniqueKey(queryRunner, "op_auth_realm", "realm_key", "default-client", "legacy-client");
        await renameUniqueKey(queryRunner, "op_auth_identity_domain", "domain_key", "default-client-users", "legacy-client-users");
    }
}

async function renameUniqueKey(queryRunner: QueryRunner, table: string, column: string, legacyKey: string, canonicalKey: string): Promise<void> {
    const legacy = await queryRunner.query(`SELECT 1 AS present FROM \`${table}\` WHERE \`${column}\` = ? LIMIT 1`, [legacyKey]) as Array<{ present: number }>;
    if (!legacy.length) return;
    const canonical = await queryRunner.query(`SELECT 1 AS present FROM \`${table}\` WHERE \`${column}\` = ? LIMIT 1`, [canonicalKey]) as Array<{ present: number }>;
    if (canonical.length) throw new Error(`Cannot migrate ${table}.${column}: both ${legacyKey} and ${canonicalKey} exist`);
    await queryRunner.query(`UPDATE \`${table}\` SET \`${column}\` = ? WHERE \`${column}\` = ?`, [canonicalKey, legacyKey]);
}
