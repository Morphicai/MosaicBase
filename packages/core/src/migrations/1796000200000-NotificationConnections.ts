import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const tables: PortableTableDefinition[] = [
    {
        name: "op_msg_connection",
        columns: [
            { name: "id", type: "varchar", length: "36", isPrimary: true },
            { name: "name", type: "varchar", length: "64" },
            { name: "driver_key", type: "varchar", length: "48" },
            { name: "environment", type: "varchar", length: "63" },
            { name: "enabled", type: "boolean", default: false },
            { name: "revision", type: "int" },
            { name: "settings_revision", type: "int" },
            { name: "credential_ref", type: "varchar", length: "128", isNullable: true },
            { name: "receipt_credential_ref", type: "varchar", length: "128", isNullable: true },
            { name: "check_state", type: "varchar", length: "20", isNullable: true },
            { name: "checked_at", type: "datetime", isNullable: true },
        ],
        indices: [{ name: "uq_msg_connection_env_name", columnNames: ["environment", "name"], isUnique: true }],
    },
    {
        name: "op_msg_connection_settings",
        columns: [
            { name: "connection_id", type: "varchar", length: "36", isPrimary: true },
            { name: "revision", type: "int", isPrimary: true },
            { name: "settings_json", type: "text" },
            { name: "purposes_json", type: "text" },
        ],
        foreignKeys: [{
            name: "fk_msg_connection_settings", columnNames: ["connection_id"], referencedTableName: "op_msg_connection",
            referencedColumnNames: ["id"], onDelete: "CASCADE",
        }],
    },
];

export class NotificationConnections1796000200000 implements MigrationInterface {
    name = "NotificationConnections1796000200000";

    async up(runner: QueryRunner) {
        await createPortableTables(runner, tables, { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner) {
        await dropPortableTables(runner, tables);
    }
}
