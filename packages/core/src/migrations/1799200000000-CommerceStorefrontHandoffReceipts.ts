import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const tables: PortableTableDefinition[] = [{
    name: "op_sys_commerce_storefront_handoff",
    columns: [
        { name: "operation_id", type: "varchar", length: "36", isPrimary: true },
        { name: "plan", type: "text" },
        { name: "core_fingerprint", type: "varchar", length: "64" },
        { name: "status", type: "varchar", length: "16" },
        { name: "entry_id", type: "int", isNullable: true },
        { name: "route_revision", type: "int", isNullable: true },
        { name: "binding", type: "text", isNullable: true },
        { name: "actor", type: "varchar", length: "100" },
        { name: "recorded_at", type: "varchar", length: "24" },
    ],
    indices: [{ name: "idx_commerce_handoff_entry_revision", columnNames: ["entry_id", "route_revision"] }],
}];

export class CommerceStorefrontHandoffReceipts1799200000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, tables, { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableTables(runner, tables);
    }
}
