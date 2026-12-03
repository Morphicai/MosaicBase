import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const tables: PortableTableDefinition[] = [{
    name: "op_msg_status_query",
    columns: [
        { name: "attempt_id", type: "varchar", length: "36", isPrimary: true },
        { name: "encrypted_payload", type: "text" },
        { name: "iv", type: "varchar", length: "32" },
        { name: "auth_tag", type: "varchar", length: "32" },
        { name: "expires_at_ms", type: "bigint" },
    ],
    indices: [{ name: "idx_msg_status_query_expiry", columnNames: ["expires_at_ms"] }],
    foreignKeys: [{
        name: "fk_msg_status_query_attempt", columnNames: ["attempt_id"],
        referencedTableName: "op_msg_attempt", referencedColumnNames: ["id"], onDelete: "CASCADE",
    }],
}];

export class NotificationStatusQueries1796000600000 implements MigrationInterface {
    name = "NotificationStatusQueries1796000600000";

    async up(runner: QueryRunner) {
        await createPortableTables(runner, tables, { Table, TableForeignKey, TableIndex });
    }

    async down(runner: QueryRunner) { await dropPortableTables(runner, tables); }
}
