import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

const TABLE = "op_sys_form_entry";
const SNAPSHOT = "schema_snapshot";

export class FormEntrySchemaSnapshot1795600000000 implements MigrationInterface {
    name = "FormEntrySchemaSnapshot1795600000000";

    async up(runner: QueryRunner): Promise<void> {
        if (!(await runner.hasColumn(TABLE, SNAPSHOT))) {
            await runner.addColumn(TABLE, new TableColumn({ name: SNAPSHOT, type: "text", isNullable: true }));
        }
    }

    async down(): Promise<void> {
        throw new Error("Form submissions must retain the schema that accepted them");
    }
}
