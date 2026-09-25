import { MigrationInterface, QueryRunner } from "typeorm";

/** Reversible Connection archival and explicit test-resource classification. */
export class AuthConnectionArchival1733350000000 implements MigrationInterface {
    name = "AuthConnectionArchival1733350000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("ALTER TABLE `op_auth_connection` ADD COLUMN `resource_kind` enum('standard','test') NOT NULL DEFAULT 'standard' AFTER `owner_scope`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` ADD COLUMN `archived_at` datetime NULL AFTER `enabled`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` ADD COLUMN `archived_by` varchar(64) NULL AFTER `archived_at`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` ADD INDEX `IDX_auth_connection_resource_kind` (`resource_kind`)");
        await queryRunner.query("ALTER TABLE `op_auth_connection` ADD INDEX `IDX_auth_connection_archived_at` (`archived_at`)");
        // Historical test fixtures used a stable e2e naming convention. New
        // fixtures set resource_kind explicitly; this only cleans legacy rows.
        await queryRunner.query("UPDATE `op_auth_connection` SET `resource_kind` = 'test' WHERE `connection_key` LIKE '%e2e%'");
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("ALTER TABLE `op_auth_connection` DROP INDEX `IDX_auth_connection_archived_at`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` DROP INDEX `IDX_auth_connection_resource_kind`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` DROP COLUMN `archived_by`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` DROP COLUMN `archived_at`");
        await queryRunner.query("ALTER TABLE `op_auth_connection` DROP COLUMN `resource_kind`");
    }
}
