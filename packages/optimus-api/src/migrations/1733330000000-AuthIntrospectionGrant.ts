import { MigrationInterface, QueryRunner } from "typeorm";

/** 让已登记的一/二方服务切换到受保护 internal introspection。 */
export class AuthIntrospectionGrant1733330000000 implements MigrationInterface {
    name = "AuthIntrospectionGrant1733330000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`UPDATE \`op_sys_service_registry\`
SET \`grants\` = JSON_ARRAY_APPEND(COALESCE(NULLIF(\`grants\`, ''), JSON_ARRAY()), '$', 'auth:introspect')
WHERE \`trust_level\` IN ('first-party', 'second-party')
  AND JSON_SEARCH(COALESCE(NULLIF(\`grants\`, ''), JSON_ARRAY()), 'one', 'auth:introspect') IS NULL`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`UPDATE \`op_sys_service_registry\`
SET \`grants\` = JSON_REMOVE(\`grants\`, JSON_UNQUOTE(JSON_SEARCH(\`grants\`, 'one', 'auth:introspect')))
WHERE JSON_SEARCH(\`grants\`, 'one', 'auth:introspect') IS NOT NULL`);
    }
}
