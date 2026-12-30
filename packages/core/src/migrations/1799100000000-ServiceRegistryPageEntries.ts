import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const TABLE = "op_sys_service_registry";
const COLUMN = "page_entry_name";
const INDEX = "uq_service_registry_page_entry_name";

export class ServiceRegistryPageEntries1799100000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, TABLE, new TableColumn({
            name: COLUMN, type: "varchar", length: "50", isNullable: true,
        }));
        await addPortableColumn(runner, TABLE, new TableColumn({
            name: "portal_asset", type: "boolean", default: false,
        }));
        await addPortableColumn(runner, TABLE, new TableColumn({
            name: "commerce_binding_started", type: "boolean", default: false,
        }));
        if (!(await runner.getTable(TABLE))?.indices.some(index => index.name === INDEX)) {
            await runner.createIndex(TABLE, new TableIndex({ name: INDEX, columnNames: [COLUMN], isUnique: true }));
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        if ((await runner.getTable(TABLE))?.indices.some(index => index.name === INDEX)) {
            await runner.dropIndex(TABLE, INDEX);
        }
        await dropPortableColumn(runner, TABLE, COLUMN);
        await dropPortableColumn(runner, TABLE, "portal_asset");
        await dropPortableColumn(runner, TABLE, "commerce_binding_started");
    }
}
