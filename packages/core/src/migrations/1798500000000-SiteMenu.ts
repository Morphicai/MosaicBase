import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const tables: PortableTableDefinition[] = [{
    name: "op_sys_site_menu",
    columns: [
        { name: "id", type: "int", isPrimary: true },
        { name: "revision", type: "int" },
        { name: "items", type: "text" },
    ],
}];

export class SiteMenu1798500000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, tables, { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableTables(runner, tables);
    }
}
