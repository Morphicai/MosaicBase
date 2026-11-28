import { MigrationInterface, QueryRunner } from "typeorm";
import { findBy, updateBy } from "./schema/portable-data";

/** Rename only the old platform-owned labels; stable keys remain unchanged. */
export class NameDefaultClientAuthRealm1733360000000 implements MigrationInterface {
    name = "NameDefaultClientAuthRealm1733360000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await renameLabel(queryRunner, "op_auth_identity_domain", "domain_key", "legacy-client-users", "Legacy C端用户目录", "默认 C端用户目录");
        await renameLabel(queryRunner, "op_auth_realm", "realm_key", "legacy-client", "Legacy C端认证入口", "默认 C端认证入口");
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await renameLabel(queryRunner, "op_auth_identity_domain", "domain_key", "legacy-client-users", "默认 C端用户目录", "Legacy C端用户目录");
        await renameLabel(queryRunner, "op_auth_realm", "realm_key", "legacy-client", "默认 C端认证入口", "Legacy C端认证入口");
    }
}

async function renameLabel(queryRunner: QueryRunner, table: string, keyColumn: string, key: string, oldName: string, newName: string): Promise<void> {
    const row = await findBy(queryRunner, table, keyColumn, key);
    if (row?.name === oldName) await updateBy(queryRunner, table, keyColumn, key, { name: newName });
}
