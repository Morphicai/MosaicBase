import { MigrationInterface, QueryRunner } from "typeorm";
import { deleteBy } from "./schema/portable-data";

/** Withdraw platform entry records only; business data and role grants remain intact. */
export class DeferBusinessSubapps1791690000000 implements MigrationInterface {
    name = "DeferBusinessSubapps1791690000000";

    async up(queryRunner: QueryRunner): Promise<void> {
        const quote = (name: string) => queryRunner.connection.driver.escape(name);
        const parameter = queryRunner.connection.options.type === "postgres" ? "$1" : "?";
        for (const key of ["partner-service", "marketing-service", "order-service"]) {
            await queryRunner.query(
                `UPDATE ${quote("op_sys_service_registry")} SET ${quote("parent_key")} = NULL WHERE ${quote("parent_key")} = ${parameter}`,
                [key],
            );
            await deleteBy(queryRunner, "op_sys_service_manifest_history", "service_key", key);
            await deleteBy(queryRunner, "op_sys_service_registry", "key", key);
        }
    }

    async down(): Promise<void> {
        throw new Error("Deferred business registrations must be explicitly re-onboarded after acceptance");
    }
}
