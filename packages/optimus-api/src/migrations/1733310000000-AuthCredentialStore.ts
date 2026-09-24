import { MigrationInterface, QueryRunner } from "typeorm";

/** Provider Secret 的版本化密文存储；不含任何明文或默认密钥。 */
export class AuthCredentialStore1733310000000 implements MigrationInterface {
    name = "AuthCredentialStore1733310000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE \`op_auth_credential\` (
  \`credential_id\` bigint NOT NULL AUTO_INCREMENT,
  \`credential_ref\` varchar(64) NOT NULL,
  \`version\` int NOT NULL,
  \`encrypted_payload\` text NOT NULL,
  \`iv\` varchar(32) NOT NULL,
  \`auth_tag\` varchar(32) NOT NULL,
  \`key_version\` int NOT NULL DEFAULT 1,
  \`is_active\` tinyint NOT NULL DEFAULT 1,
  \`rotated_by\` varchar(64) DEFAULT NULL,
  \`rotated_at\` datetime DEFAULT NULL,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`credential_id\`),
  UNIQUE KEY \`IDX_f75ebe55de7674f525712847f5\` (\`credential_ref\`,\`version\`),
  KEY \`IDX_1e2605b23e00c69839a11aec39\` (\`credential_ref\`),
  KEY \`IDX_a883c7984ab1572449a093ba2a\` (\`is_active\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Auth Provider Secret密文版本'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_credential`");
    }
}
