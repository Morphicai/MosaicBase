import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

export class ApplicationOperations1792800000000 implements MigrationInterface {
    name = "ApplicationOperations1792800000000";
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, "op_sys_service_registry", new TableColumn({ name: "configuration_revision", type: "integer", default: 1, isNullable: false }));
        // Unconfigured extra relations are null; the existing owner relation remains authoritative.
        // Keep management metadata separate from runtime MF configuration, without JSON backfills.
        await addPortableColumn(runner, "op_sys_federation_application", new TableColumn({ name: "entry_service_keys", type: "text", isNullable: true }));
    }
    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, "op_sys_federation_application", "entry_service_keys");
        await dropPortableColumn(runner, "op_sys_service_registry", "configuration_revision");
    }
}
