import { MigrationInterface, QueryRunner } from "typeorm";
import { deleteBy } from "./schema/portable-data";

/** Remove only the retired example and its disposable test data. */
export class RetireDemoActivity1791670000000 implements MigrationInterface {
    name = "RetireDemoActivity1791670000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        // Physical columns keep migrations independent of loaded Entity metadata.
        const quote = (name: string) => queryRunner.connection.driver.escape(name);
        const parameter = queryRunner.connection.options.type === "postgres" ? "$1" : "?";
        await queryRunner.query(
            `UPDATE ${quote("op_sys_service_registry")} SET ${quote("parent_key")} = NULL WHERE ${quote("parent_key")} = ${parameter}`,
            ["demo-activity"],
        );
        await deleteBy(queryRunner, "op_sys_service_manifest_history", "service_key", "demo-activity");
        await deleteBy(queryRunner, "op_sys_service_registry", "key", "demo-activity");
        await deleteBy(queryRunner, "op_sys_dictionary", "collection", "demo-activity-config");
        await deleteBy(queryRunner, "op_sys_dictionary_collection", "name", "demo-activity-config");
        await queryRunner.query(
            `DELETE FROM ${quote("op_sys_role_menu")} WHERE ${quote("permission_code")} LIKE ${parameter}`,
            ["demo-activity:%"],
        );
    }

    public async down(): Promise<void> {
        throw new Error("Retired demonstration data cannot be restored by a migration rollback");
    }
}
