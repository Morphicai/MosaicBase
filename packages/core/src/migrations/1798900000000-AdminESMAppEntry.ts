import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const table = "op_sys_service_registry";
const column = "admin_esm_app";

export class AdminESMAppEntry1798900000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, table,
            new TableColumn({ name: column, type: "text", isNullable: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, table, column);
    }
}
