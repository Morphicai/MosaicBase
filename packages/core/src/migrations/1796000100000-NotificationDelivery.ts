import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import type { TableColumnOptions } from "typeorm/schema-builder/options/TableColumnOptions";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const varchar = (name: string, length: number, options: Partial<TableColumnOptions> = {}): TableColumnOptions =>
    ({ name, type: "varchar", length: String(length), ...options });
const number = (name: string, type: "int" | "bigint", isNullable = false): TableColumnOptions => ({ name, type, isNullable });

// Historical migrations use the frozen schema, not current Entity metadata.
const tables: PortableTableDefinition[] = [
    {
        name: "op_msg_message",
        columns: [
            varchar("id", 36, { isPrimary: true }),
            varchar("origin", 16),
            varchar("source_id", 64),
            varchar("scene_key", 64),
            varchar("dedupe_key", 64),
            varchar("fingerprint", 64),
            varchar("state", 16),
            varchar("policy_revision", 64),
            number("created_at_ms", "bigint"),
        ],
        indices: [
            { name: "uq_msg_dedupe", columnNames: ["dedupe_key"], isUnique: true },
            { name: "idx_msg_origin_time", columnNames: ["origin","source_id","created_at_ms"] },
            { name: "idx_msg_scene_time", columnNames: ["scene_key","created_at_ms"] },
            { name: "idx_msg_state_time", columnNames: ["state","created_at_ms"] },
        ],
    },
    {
        name: "op_msg_attempt",
        columns: [
            varchar("id", 36, { isPrimary: true }),
            varchar("message_id", 36),
            number("sequence", "int"),
            varchar("connection_id", 64),
            varchar("connection_revision", 64),
            varchar("template_revision", 64),
            varchar("locale", 63),
            varchar("masked_recipient", 160),
            varchar("state", 16),
            varchar("provider_message_id", 128, { isNullable: true }),
            number("accepted_at_ms", "bigint", true),
            number("deadline_at_ms", "bigint"),
            number("receipt_at_ms", "bigint", true),
        ],
        indices: [
            { name: "uq_msg_attempt_seq", columnNames: ["message_id","sequence"], isUnique: true },
            { name: "idx_msg_attempt_provider", columnNames: ["connection_id","provider_message_id"] },
        ],
        foreignKeys: [{ name: "fk_msg_attempt_message", columnNames: ["message_id"], referencedTableName: "op_msg_message", referencedColumnNames: ["id"], onDelete: "CASCADE" }],
    },
    {
        name: "op_msg_event",
        columns: [
            varchar("id", 36, { isPrimary: true }),
            varchar("attempt_id", 36),
            varchar("state", 16),
            varchar("code", 64, { isNullable: true }),
            number("occurred_at_ms", "bigint"),
        ],
        indices: [
            { name: "idx_msg_event_attempt_time", columnNames: ["attempt_id","occurred_at_ms"] },
        ],
        foreignKeys: [{ name: "fk_msg_event_attempt", columnNames: ["attempt_id"], referencedTableName: "op_msg_attempt", referencedColumnNames: ["id"], onDelete: "CASCADE" }],
    },
    {
        name: "op_msg_quota",
        columns: [
            varchar("id", 64, { isPrimary: true }),
            number("window_end_ms", "bigint"),
            number("used", "int"),
        ],
        indices: [
            { name: "idx_msg_quota_expiration", columnNames: ["window_end_ms"] },
        ],
    },
];

export class NotificationDelivery1796000100000 implements MigrationInterface {
    name = "NotificationDelivery1796000100000";

    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, tables, { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableTables(runner, tables);
    }
}
