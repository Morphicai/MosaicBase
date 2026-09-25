import { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Moves the *authentication facts* of historical local accounts into Auth.
 *
 * This migration intentionally uses static SQL only. A migration cannot safely
 * consume a deployment secret, so imported identifiers use key version 0: a
 * non-reversible compatibility digest. Runtime upgrades it to the current
 * keyed HMAC version after the first successful local authentication. New
 * identifiers are never created with v0.
 *
 * The down direction is intentionally blocked: newly registered users after
 * this migration need not have a representable legacy password/identifier row.
 * Application rollback keeps these tables intact and switches reads back only
 * during the declared compatibility window.
 */
export class LocalPasswordProvider1733380000000 implements MigrationInterface {
    name = "LocalPasswordProvider1733380000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await assertNoLegacyIdentifierCollisions(queryRunner);
        await queryRunner.query(`CREATE TABLE IF NOT EXISTS \`op_auth_local_identifier\` (
  \`local_identifier_id\` bigint NOT NULL AUTO_INCREMENT,
  \`identity_domain_id\` bigint NOT NULL,
  \`connection_id\` bigint NOT NULL,
  \`user_id\` bigint NOT NULL,
  \`identifier_kind\` enum('username','email','phone') NOT NULL,
  \`lookup_digest\` varchar(64) NOT NULL,
  \`encrypted_value\` text COLLATE utf8mb4_unicode_ci,
  \`lookup_key_version\` int NOT NULL DEFAULT 1,
  \`verified_at\` datetime DEFAULT NULL,
  \`enabled\` tinyint NOT NULL DEFAULT 1,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`local_identifier_id\`),
  UNIQUE KEY \`IDX_auth_local_identifier_lookup\` (\`identity_domain_id\`, \`connection_id\`, \`identifier_kind\`, \`lookup_digest\`),
  KEY \`IDX_auth_local_identifier_domain\` (\`identity_domain_id\`),
  KEY \`IDX_auth_local_identifier_connection\` (\`connection_id\`),
  KEY \`IDX_auth_local_identifier_user_enabled\` (\`user_id\`, \`enabled\`),
  CONSTRAINT \`FK_auth_local_identifier_domain\` FOREIGN KEY (\`identity_domain_id\`) REFERENCES \`op_auth_identity_domain\` (\`identity_domain_id\`) ON DELETE RESTRICT,
  CONSTRAINT \`FK_auth_local_identifier_connection\` FOREIGN KEY (\`connection_id\`) REFERENCES \`op_auth_connection\` (\`connection_id\`) ON DELETE RESTRICT,
  CONSTRAINT \`FK_auth_local_identifier_user\` FOREIGN KEY (\`user_id\`) REFERENCES \`op_biz_client_user\` (\`user_id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Auth归属的本地登录标识'`);

        await queryRunner.query(`CREATE TABLE IF NOT EXISTS \`op_auth_local_credential\` (
  \`local_credential_id\` bigint NOT NULL AUTO_INCREMENT,
  \`external_identity_id\` bigint NOT NULL,
  \`password_hash\` varchar(255) NOT NULL,
  \`hash_version\` int NOT NULL DEFAULT 1,
  \`password_changed_at\` datetime NOT NULL,
  \`must_change\` tinyint NOT NULL DEFAULT 0,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`local_credential_id\`),
  UNIQUE KEY \`IDX_auth_local_credential_identity\` (\`external_identity_id\`),
  CONSTRAINT \`FK_auth_local_credential_identity\` FOREIGN KEY (\`external_identity_id\`) REFERENCES \`op_auth_external_identity\` (\`external_identity_id\`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Auth归属的本地密码哈希'`);

        // Historical topology normally created this row in 173332 and renamed it
        // in 173337. Keep this defensive insert for partially provisioned older
        // environments; it remains disabled until an operator explicitly enables it.
        await queryRunner.query(`INSERT INTO \`op_auth_connection\` (
  \`connection_key\`, \`driver_key\`, \`owner_scope\`, \`credential_ref\`, \`credential_version\`, \`public_config\`, \`enabled\`
)
SELECT 'username-password', 'local-password', 'system', NULL, 1,
  '{"version":1,"loginIdentifiers":["username","email","phone"],"registrationEnabled":true,"password":{"minimumLength":8,"maximumLength":128},"recoveryEnabled":false,"requireVerifiedIdentifier":false}',
  0
WHERE NOT EXISTS (SELECT 1 FROM \`op_auth_connection\` WHERE \`connection_key\` = 'username-password')`);

        // Only fill exact platform-owned empty configuration. Never overwrite an
        // administrator-maintained local-password policy.
        await queryRunner.query(`UPDATE \`op_auth_connection\`
SET \`public_config\` = '{"version":1,"loginIdentifiers":["username","email","phone"],"registrationEnabled":true,"password":{"minimumLength":8,"maximumLength":128},"recoveryEnabled":false,"requireVerifiedIdentifier":false}'
WHERE \`connection_key\` = 'username-password'
  AND \`driver_key\` = 'local-password'
  AND (\`public_config\` IS NULL OR \`public_config\` = '' OR \`public_config\` = '{}')`);

        await queryRunner.query(`INSERT INTO \`op_auth_realm_connection\` (
  \`realm_id\`, \`connection_id\`, \`enabled\`, \`is_default\`, \`display_order\`, \`binding_config\`
)
SELECT r.\`realm_id\`, c.\`connection_id\`, 0, 0, 0, NULL
FROM \`op_auth_realm\` r
JOIN \`op_auth_connection\` c ON c.\`connection_key\` = 'username-password' AND c.\`driver_key\` = 'local-password'
WHERE r.\`realm_key\` = 'default-client'
  AND NOT EXISTS (
    SELECT 1 FROM \`op_auth_realm_connection\` existing
    WHERE existing.\`realm_id\` = r.\`realm_id\` AND existing.\`connection_id\` = c.\`connection_id\`
  )`);

        // A local password is a platform-issued identity, not an inferred email
        // identity. Import only rows that actually have a legacy password hash.
        await queryRunner.query(`INSERT INTO \`op_auth_external_identity\` (
  \`identity_domain_id\`, \`connection_id\`, \`user_id\`, \`issuer\`, \`subject\`,
  \`verified_at\`, \`last_authenticated_at\`, \`profile_snapshot\`
)
SELECT d.\`identity_domain_id\`, c.\`connection_id\`, u.\`user_id\`,
  'optimus://local/default-client-users', CONCAT('client-user:', u.\`user_id\`),
  COALESCE(u.\`created_at\`, CURRENT_TIMESTAMP()), u.\`last_login_at\`, NULL
FROM \`op_biz_client_user\` u
JOIN \`op_auth_identity_domain\` d ON d.\`domain_key\` = 'default-client-users'
JOIN \`op_auth_connection\` c ON c.\`connection_key\` = 'username-password' AND c.\`driver_key\` = 'local-password'
WHERE u.\`password_hash\` IS NOT NULL AND u.\`password_hash\` <> ''
  AND NOT EXISTS (
    SELECT 1 FROM \`op_auth_external_identity\` existing
    WHERE existing.\`identity_domain_id\` = d.\`identity_domain_id\`
      AND existing.\`connection_id\` = c.\`connection_id\`
      AND existing.\`issuer\` = 'optimus://local/default-client-users'
      AND existing.\`subject\` = CONCAT('client-user:', u.\`user_id\`)
  )`);

        await queryRunner.query(`INSERT INTO \`op_auth_local_credential\` (
  \`external_identity_id\`, \`password_hash\`, \`hash_version\`, \`password_changed_at\`, \`must_change\`
)
SELECT e.\`external_identity_id\`, u.\`password_hash\`, 0,
  COALESCE(u.\`updated_at\`, u.\`created_at\`, CURRENT_TIMESTAMP()), 0
FROM \`op_biz_client_user\` u
JOIN \`op_auth_identity_domain\` d ON d.\`domain_key\` = 'default-client-users'
JOIN \`op_auth_connection\` c ON c.\`connection_key\` = 'username-password' AND c.\`driver_key\` = 'local-password'
JOIN \`op_auth_external_identity\` e ON e.\`identity_domain_id\` = d.\`identity_domain_id\`
  AND e.\`connection_id\` = c.\`connection_id\`
  AND e.\`issuer\` = 'optimus://local/default-client-users'
  AND e.\`subject\` = CONCAT('client-user:', u.\`user_id\`)
WHERE u.\`password_hash\` IS NOT NULL AND u.\`password_hash\` <> ''
  AND NOT EXISTS (
    SELECT 1 FROM \`op_auth_local_credential\` existing
    WHERE existing.\`external_identity_id\` = e.\`external_identity_id\`
  )`);

        await insertLegacyIdentifiers(queryRunner, "username", "u.`username`");
        await insertLegacyIdentifiers(queryRunner, "email", "u.`email`");
        await insertLegacyIdentifiers(queryRunner, "phone", "u.`phone`");
    }

    public async down(): Promise<void> {
        throw new Error("LocalPasswordProvider1733380000000 is intentionally irreversible: preserve Auth-owned credentials and use the application compatibility rollback window instead.");
    }
}

async function insertLegacyIdentifiers(queryRunner: QueryRunner, kind: "username" | "email" | "phone", sourceColumn: string): Promise<void> {
    // v0 is deliberately marked as compatibility-only. Runtime upgrades it to a
    // keyed lookup digest after a successful authentication once a deployment
    // supplies AUTH_IDENTIFIER_LOOKUP_KEY.
    const normalized = normalizedSql(kind, sourceColumn);
    await queryRunner.query(`INSERT INTO \`op_auth_local_identifier\` (
  \`identity_domain_id\`, \`connection_id\`, \`user_id\`, \`identifier_kind\`, \`lookup_digest\`,
  \`encrypted_value\`, \`lookup_key_version\`, \`verified_at\`, \`enabled\`
)
SELECT d.\`identity_domain_id\`, c.\`connection_id\`, u.\`user_id\`, '${kind}',
  SHA2(CONCAT('optimus-local-identifier-v0:${kind}:', ${normalized}), 256),
  NULL, 0, NULL, 1
FROM \`op_biz_client_user\` u
JOIN \`op_auth_identity_domain\` d ON d.\`domain_key\` = 'default-client-users'
JOIN \`op_auth_connection\` c ON c.\`connection_key\` = 'username-password' AND c.\`driver_key\` = 'local-password'
WHERE u.\`password_hash\` IS NOT NULL AND u.\`password_hash\` <> ''
  AND ${sourceColumn} IS NOT NULL AND TRIM(${sourceColumn}) <> ''
  AND NOT EXISTS (
    SELECT 1 FROM \`op_auth_local_identifier\` existing
    WHERE existing.\`identity_domain_id\` = d.\`identity_domain_id\`
      AND existing.\`connection_id\` = c.\`connection_id\`
      AND existing.\`identifier_kind\` = '${kind}'
      AND existing.\`lookup_digest\` = SHA2(CONCAT('optimus-local-identifier-v0:${kind}:', ${normalized}), 256)
  )`);
}

/**
 * The check intentionally returns only kind/count, never values. It is safe to
 * run as an operator dry-run and prevents a MySQL DDL/data partial-write retry
 * from discovering an identifier collision halfway through import.
 */
async function assertNoLegacyIdentifierCollisions(queryRunner: QueryRunner): Promise<void> {
    const rows = await queryRunner.query(`SELECT \`identifier_kind\`, COUNT(DISTINCT \`user_id\`) AS \`conflict_count\`
FROM (
  SELECT 'username' AS \`identifier_kind\`, u.\`user_id\`, ${normalizedSql("username", "u.\`username\`")} AS \`normalized_value\`
  FROM \`op_biz_client_user\` u
  WHERE u.\`password_hash\` IS NOT NULL AND u.\`password_hash\` <> '' AND u.\`username\` IS NOT NULL AND TRIM(u.\`username\`) <> ''
  UNION ALL
  SELECT 'email' AS \`identifier_kind\`, u.\`user_id\`, ${normalizedSql("email", "u.\`email\`")} AS \`normalized_value\`
  FROM \`op_biz_client_user\` u
  WHERE u.\`password_hash\` IS NOT NULL AND u.\`password_hash\` <> '' AND u.\`email\` IS NOT NULL AND TRIM(u.\`email\`) <> ''
  UNION ALL
  SELECT 'phone' AS \`identifier_kind\`, u.\`user_id\`, ${normalizedSql("phone", "u.\`phone\`")} AS \`normalized_value\`
  FROM \`op_biz_client_user\` u
  WHERE u.\`password_hash\` IS NOT NULL AND u.\`password_hash\` <> '' AND u.\`phone\` IS NOT NULL AND TRIM(u.\`phone\`) <> ''
) \`legacy_identifiers\`
GROUP BY \`identifier_kind\`, \`normalized_value\`
HAVING COUNT(DISTINCT \`user_id\`) > 1
LIMIT 11`) as Array<{ identifier_kind: string; conflict_count: number | string }>;
    if (rows.length) {
        const summary = rows.map((row) => `${row.identifier_kind}:${Number(row.conflict_count)}`).join(", ");
        throw new Error(`Local password migration found normalized identifier conflicts (${summary}); run the read-only audit and resolve them before retrying`);
    }
}

function normalizedSql(kind: "username" | "email" | "phone", sourceColumn: string): string {
    if (kind === "phone") return `REPLACE(REPLACE(REPLACE(REPLACE(TRIM(${sourceColumn}), ' ', ''), '-', ''), '(', ''), ')', '')`;
    return `LOWER(TRIM(${sourceColumn}))`;
}
