import { MigrationInterface, QueryRunner } from "typeorm";
import { deleteBy } from "./schema/portable-data";

/** Unregister the retired processes without losing the service event history. */
export class RetireLegacyPlatformServices1794400000000 implements MigrationInterface {
    name = "RetireLegacyPlatformServices1794400000000";

    async up(queryRunner: QueryRunner): Promise<void> {
        const parameter = queryRunner.connection.options.type === "postgres" ? "$1" : "?";
        const q = (name: string) => queryRunner.connection.driver.escape(name);
        const table = q("op_sys_service_registry");
        for (const key of ["agent-service", "optimus-ui"]) {
            await queryRunner.query(`UPDATE ${table} SET ${q("parent_key")} = NULL WHERE ${q("parent_key")} = ${parameter}`, [key]);
            await deleteBy(queryRunner, "op_sys_service_registry", "key", key);
        }
        await queryRunner.query(`UPDATE ${table} SET ${q("tools_path")} = NULL WHERE ${q("key")} = ${parameter}`, ["optimus-api"]);
        for (const code of ["platform:agent:read", "platform:agent:write", "platform:agent:*"]) {
            await deleteBy(queryRunner, "op_sys_role_menu", "permission_code", code);
        }
    }

    async down(): Promise<void> {
        // Retired processes have no runtime to register. Their event history remains available.
    }
}
