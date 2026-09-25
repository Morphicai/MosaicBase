import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * 把既有本地 C 端账号链路显式放进新的 Auth 模型。
 *
 * 原外部账号表没有 issuer/Connection 概念，迁移时保守地收拢为一个 disabled
 * legacy-external Driver，并把旧 platform 编进 issuer；它不会自动启用登录，只保留
 * 已有映射，等待后续真实 Provider 完成验证后接管。
 */
export class SeedLegacyClientAuthRealm1733320000000 implements MigrationInterface {
    name = "SeedLegacyClientAuthRealm1733320000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        // This migration must never use current Entity metadata: later
        // migrations add columns to op_auth_connection, which do not exist at
        // this point in a fresh migration sequence. Pin the v173332 schema
        // explicitly, then let later migrations rename/extend it.
        await queryRunner.query(`INSERT INTO \`op_auth_identity_domain\` (\`domain_key\`, \`name\`, \`owner_scope\`, \`enabled\`)
SELECT 'legacy-client-users', 'Legacy C端用户目录', 'system', 1
WHERE NOT EXISTS (SELECT 1 FROM \`op_auth_identity_domain\` WHERE \`domain_key\` = 'legacy-client-users')`);

        await queryRunner.query(`INSERT INTO \`op_auth_connection\` (\`connection_key\`, \`driver_key\`, \`owner_scope\`, \`credential_ref\`, \`credential_version\`, \`public_config\`, \`enabled\`)
SELECT 'legacy-local-password', 'local-password', 'system', NULL, 1, NULL, 1
WHERE NOT EXISTS (SELECT 1 FROM \`op_auth_connection\` WHERE \`connection_key\` = 'legacy-local-password')`);

        await queryRunner.query(`INSERT INTO \`op_auth_realm\` (\`identity_domain_id\`, \`realm_key\`, \`name\`, \`public_config\`, \`session_policy\`, \`enabled\`)
SELECT d.\`identity_domain_id\`, 'legacy-client', 'Legacy C端认证入口', NULL, NULL, 1
FROM \`op_auth_identity_domain\` d
WHERE d.\`domain_key\` = 'legacy-client-users'
  AND NOT EXISTS (SELECT 1 FROM \`op_auth_realm\` WHERE \`realm_key\` = 'legacy-client')`);

        await queryRunner.query(`INSERT IGNORE INTO \`op_auth_realm_connection\` (\`realm_id\`, \`connection_id\`, \`enabled\`, \`is_default\`, \`display_order\`, \`binding_config\`)
SELECT r.\`realm_id\`, c.\`connection_id\`, 1, 1, 0, NULL
FROM \`op_auth_realm\` r CROSS JOIN \`op_auth_connection\` c
WHERE r.\`realm_key\` = 'legacy-client' AND c.\`connection_key\` = 'legacy-local-password'`);

        await queryRunner.query(`INSERT INTO \`op_auth_connection\` (\`connection_key\`, \`driver_key\`, \`owner_scope\`, \`credential_version\`, \`enabled\`)
SELECT 'legacy-external-accounts', 'legacy-external', 'system', 1, 0
WHERE NOT EXISTS (SELECT 1 FROM \`op_auth_connection\` WHERE \`connection_key\` = 'legacy-external-accounts')
  AND EXISTS (SELECT 1 FROM \`op_biz_client_user_external_account\`)`);

        await queryRunner.query(`INSERT INTO \`op_auth_realm\` (\`identity_domain_id\`, \`realm_key\`, \`name\`, \`enabled\`)
SELECT d.\`identity_domain_id\`, 'legacy-client', 'Legacy C端认证入口', 1
FROM \`op_auth_identity_domain\` d
WHERE d.\`domain_key\` = 'legacy-client-users'
  AND NOT EXISTS (SELECT 1 FROM \`op_auth_realm\` WHERE \`realm_key\` = 'legacy-client')`);

        await queryRunner.query(`INSERT IGNORE INTO \`op_auth_realm_connection\` (\`realm_id\`, \`connection_id\`, \`enabled\`, \`is_default\`, \`display_order\`)
SELECT r.\`realm_id\`, c.\`connection_id\`, 0, 0, 100
FROM \`op_auth_realm\` r CROSS JOIN \`op_auth_connection\` c
WHERE r.\`realm_key\` = 'legacy-client' AND c.\`connection_key\` = 'legacy-external-accounts'`);

        await queryRunner.query(`INSERT IGNORE INTO \`op_auth_external_identity\`
  (\`identity_domain_id\`, \`connection_id\`, \`user_id\`, \`issuer\`, \`subject\`, \`verified_at\`, \`last_authenticated_at\`, \`profile_snapshot\`)
SELECT d.\`identity_domain_id\`, c.\`connection_id\`, e.\`user_id\`, CONCAT('legacy:', e.\`platform\`), e.\`external_user_id\`,
       e.\`bind_time\`, e.\`last_sync_time\`,
       JSON_OBJECT('username', e.\`external_username\`, 'email', e.\`external_email\`, 'avatar', e.\`external_avatar\`)
FROM \`op_biz_client_user_external_account\` e
CROSS JOIN \`op_auth_identity_domain\` d
CROSS JOIN \`op_auth_connection\` c
WHERE d.\`domain_key\` = 'legacy-client-users'
  AND c.\`connection_key\` = 'legacy-external-accounts'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DELETE i FROM \`op_auth_external_identity\` i
INNER JOIN \`op_auth_connection\` c ON c.\`connection_id\` = i.\`connection_id\`
WHERE c.\`connection_key\` = 'legacy-external-accounts'`);
        await queryRunner.query(`DELETE rc FROM \`op_auth_realm_connection\` rc
INNER JOIN \`op_auth_connection\` c ON c.\`connection_id\` = rc.\`connection_id\`
WHERE c.\`connection_key\` IN ('legacy-local-password', 'legacy-external-accounts')`);
        await queryRunner.query("DELETE FROM `op_auth_realm` WHERE `realm_key` = 'legacy-client'");
        await queryRunner.query("DELETE FROM `op_auth_connection` WHERE `connection_key` IN ('legacy-local-password', 'legacy-external-accounts')");
        await queryRunner.query("DELETE FROM `op_auth_identity_domain` WHERE `domain_key` = 'legacy-client-users'");
    }
}
