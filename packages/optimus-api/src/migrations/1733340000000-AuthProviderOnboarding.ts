import { MigrationInterface, QueryRunner } from "typeorm";

/** Guided Provider onboarding metadata; legacy/manual Connections remain valid. */
export class AuthProviderOnboarding1733340000000 implements MigrationInterface {
    name = "AuthProviderOnboarding1733340000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("ALTER TABLE `op_auth_connection` ADD COLUMN `integration_id` bigint NULL AFTER `owner_scope`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` ADD COLUMN `config_fingerprint` varchar(128) NULL AFTER `public_config`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` ADD INDEX `IDX_auth_connection_integration_id` (`integration_id`)");
        await queryRunner.query(`CREATE TABLE \`op_auth_provider_integration\` (
  \`integration_id\` bigint NOT NULL AUTO_INCREMENT,
  \`integration_key\` varchar(64) NOT NULL,
  \`provider_kind\` varchar(64) NOT NULL,
  \`mode\` enum('manual','managed') NOT NULL DEFAULT 'manual',
  \`owner_scope\` varchar(100) NOT NULL DEFAULT 'system',
  \`provisioning_credential_ref\` varchar(191) DEFAULT NULL,
  \`status\` enum('active','degraded','disabled') NOT NULL DEFAULT 'active',
  \`last_discovered_at\` datetime DEFAULT NULL,
  \`last_verified_at\` datetime DEFAULT NULL,
  \`sync_status\` varchar(32) DEFAULT NULL,
  \`config_fingerprint\` varchar(128) DEFAULT NULL,
  \`discovery_snapshot\` text COLLATE utf8mb4_unicode_ci,
  \`failure_summary\` text COLLATE utf8mb4_unicode_ci,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`integration_id\`),
  UNIQUE KEY \`IDX_auth_provider_integration_key\` (\`integration_key\`),
  KEY \`IDX_auth_provider_integration_kind\` (\`provider_kind\`),
  KEY \`IDX_auth_provider_integration_status\` (\`status\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Provider onboarding integration account'`);
        await queryRunner.query(`CREATE TABLE \`op_auth_onboarding_run\` (
  \`onboarding_run_id\` bigint NOT NULL AUTO_INCREMENT,
  \`run_id\` varchar(64) NOT NULL,
  \`provider_kind\` varchar(64) NOT NULL,
  \`mode\` enum('manual','managed') NOT NULL,
  \`integration_key\` varchar(64) DEFAULT NULL,
  \`actor_id\` varchar(64) DEFAULT NULL,
  \`status\` enum('draft','collecting','planned','awaiting-confirmation','applying','verifying','completed','failed','cancelled') NOT NULL DEFAULT 'draft',
  \`expires_at\` datetime NOT NULL,
  \`plan_version\` int NOT NULL DEFAULT 0,
  \`idempotency_key\` varchar(128) DEFAULT NULL,
  \`failure_summary\` text COLLATE utf8mb4_unicode_ci,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  \`updated_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`onboarding_run_id\`),
  UNIQUE KEY \`IDX_auth_onboarding_run_id\` (\`run_id\`),
  KEY \`IDX_auth_onboarding_run_status\` (\`status\`),
  KEY \`IDX_auth_onboarding_run_expiry\` (\`expires_at\`),
  KEY \`IDX_auth_onboarding_run_idempotency\` (\`idempotency_key\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Provider onboarding run'`);
        await queryRunner.query(`CREATE TABLE \`op_auth_onboarding_plan\` (
  \`plan_id\` bigint NOT NULL AUTO_INCREMENT,
  \`run_id\` varchar(64) NOT NULL,
  \`version\` int NOT NULL,
  \`actions\` text COLLATE utf8mb4_unicode_ci NOT NULL,
  \`public_preview\` text COLLATE utf8mb4_unicode_ci NOT NULL,
  \`permission_summary\` text COLLATE utf8mb4_unicode_ci NOT NULL,
  \`config_fingerprint\` varchar(128) NOT NULL,
  \`expires_at\` datetime NOT NULL,
  \`confirmed_at\` datetime DEFAULT NULL,
  \`confirmed_by\` varchar(64) DEFAULT NULL,
  \`applied_at\` datetime DEFAULT NULL,
  \`created_at\` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (\`plan_id\`),
  UNIQUE KEY \`IDX_auth_onboarding_plan_version\` (\`run_id\`,\`version\`),
  KEY \`IDX_auth_onboarding_plan_run\` (\`run_id\`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='Immutable onboarding plan version'`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_onboarding_plan`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_onboarding_run`");
        await queryRunner.query("DROP TABLE IF EXISTS `op_auth_provider_integration`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` DROP INDEX `IDX_auth_connection_integration_id`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` DROP COLUMN `config_fingerprint`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` DROP COLUMN `integration_id`");
    }
}
