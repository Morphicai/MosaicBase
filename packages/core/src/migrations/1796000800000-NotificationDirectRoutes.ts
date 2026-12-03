import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const tables: PortableTableDefinition[] = [{
    name: "op_msg_direct_route",
    columns: [
        { name: "environment", type: "varchar", length: "63", isPrimary: true },
        { name: "channel", type: "varchar", length: "12", isPrimary: true },
        { name: "connection_id", type: "varchar", length: "36", isNullable: true },
        { name: "revision", type: "int" },
    ],
}];

export class NotificationDirectRoutes1796000800000 implements MigrationInterface {
    name = "NotificationDirectRoutes1796000800000";

    async up(runner: QueryRunner) {
        await createPortableTables(runner, tables, { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner) {
        await dropPortableTables(runner, tables);
    }
}
