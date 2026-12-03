import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const table: PortableTableDefinition = {
    name: "op_msg_receipt",
    columns: [
        { name: "id", type: "varchar", length: "64", isPrimary: true },
        { name: "connection_id", type: "varchar", length: "36" },
        { name: "provider_message_id", type: "varchar", length: "128" },
        { name: "state", type: "varchar", length: "16" },
        { name: "code", type: "varchar", length: "64", isNullable: true },
        { name: "occurred_at_ms", type: "bigint" },
        { name: "received_at_ms", type: "bigint" },
        { name: "attempt_id", type: "varchar", length: "36", isNullable: true },
    ],
    indices: [
        { name: "idx_msg_receipt_correlation", columnNames: ["connection_id", "provider_message_id", "attempt_id"] },
        { name: "idx_msg_receipt_expiry", columnNames: ["connection_id", "attempt_id", "received_at_ms"] },
    ],
};

export class NotificationReceipts1796000400000 implements MigrationInterface {
    name = "NotificationReceipts1796000400000";

    async up(runner: QueryRunner) {
        await createPortableTables(runner, [table], { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner) {
        await dropPortableTables(runner, [table]);
    }
}
