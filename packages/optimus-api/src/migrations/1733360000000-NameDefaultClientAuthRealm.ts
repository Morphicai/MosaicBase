import { MigrationInterface, QueryRunner } from "typeorm";

/** Rename only the old platform-owned labels; stable keys remain unchanged. */
export class NameDefaultClientAuthRealm1733360000000 implements MigrationInterface {
    name = "NameDefaultClientAuthRealm1733360000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("UPDATE `op_auth_identity_domain` SET `name` = '默认 C端用户目录' WHERE `domain_key` = 'legacy-client-users' AND `name` = 'Legacy C端用户目录'");
        await queryRunner.query("UPDATE `op_auth_realm` SET `name` = '默认 C端认证入口' WHERE `realm_key` = 'legacy-client' AND `name` = 'Legacy C端认证入口'");
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query("UPDATE `op_auth_identity_domain` SET `name` = 'Legacy C端用户目录' WHERE `domain_key` = 'legacy-client-users' AND `name` = '默认 C端用户目录'");
        await queryRunner.query("UPDATE `op_auth_realm` SET `name` = 'Legacy C端认证入口' WHERE `realm_key` = 'legacy-client' AND `name` = '默认 C端认证入口'");
    }
}
