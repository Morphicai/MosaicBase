import { MigrationInterface, QueryRunner, Table, TableColumn, TableColumnOptions, TableIndex } from "typeorm";

const text = (name: string, length: number, isNullable = false): TableColumnOptions =>
    ({ name, type: "varchar", length: String(length), isNullable });
const table = "op_sys_application_declaration";
const directory = "op_sys_service_registry";
const identities = "op_sys_mf_identity";
const legacyPublisherIndex = "uq_mf_publisher_key";

export class ApplicationDeclarationDiscovery1794900000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        const timestamp = runner.connection.options.type === "postgres" ? "timestamp" : "datetime";
        await runner.dropIndex(identities, legacyPublisherIndex);
        await runner.dropColumns(identities, ["publisherKey", "canPublish"]);
        await runner.addColumn("op_deployment", new TableColumn({ name: "runtime_identity_digest", type: "varchar", length: "64", isNullable: true }));
        await runner.addColumn(directory, new TableColumn({ name: "declaration_owner_id", type: "int", isNullable: true }));
        await runner.createIndex(directory, new TableIndex({ name: "ix_service_declaration_owner", columnNames: ["declaration_owner_id"] }));
        await runner.createTable(new Table({
            name: table,
            columns: [
                { name: "service_id", type: "int", isPrimary: true },
                text("origin", 500),
                { name: "revision", type: "integer", default: 1 },
                text("deployment_attempt", 64, true),
                text("runtime_proof", 64, true),
                { name: "candidate", type: "text", isNullable: true },
                text("active_fingerprint", 64, true),
                { name: "active_declaration", type: "text", isNullable: true },
                { name: "public_enabled", type: "boolean", default: false },
                text("error", 500, true),
                { name: "checked_at", type: timestamp, isNullable: true },
                { name: "created_at", type: timestamp, default: "CURRENT_TIMESTAMP" },
            ],
            indices: [{ columnNames: ["checked_at"] }],
            foreignKeys: [{
                columnNames: ["service_id"], referencedTableName: "op_sys_service_registry", referencedColumnNames: ["id"], onDelete: "CASCADE",
            }],
        }));
        await runner.createTable(new Table({
            name: "op_sys_mf_discovery",
            columns: [
                { name: "service_id", type: "int", isPrimary: true },
                { ...text("publisher_key", 50), isUnique: true },
                { name: "enabled", type: "boolean", default: true },
                { name: "revision", type: "integer", default: 1 },
                { name: "checked_at", type: timestamp, isNullable: true },
                text("error", 500, true),
            ],
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.addColumns(identities, [
            new TableColumn(text("publisherKey", 50, true)),
            new TableColumn({ name: "canPublish", type: "boolean", default: false }),
        ]);
        await runner.createIndex(identities, new TableIndex({ name: legacyPublisherIndex, columnNames: ["publisherKey"], isUnique: true }));
        await runner.dropColumn("op_deployment", "runtime_identity_digest");
        await runner.dropTable("op_sys_mf_discovery");
        await runner.dropTable(table);
        await runner.dropIndex(directory, "ix_service_declaration_owner");
        await runner.dropColumn(directory, "declaration_owner_id");
    }
}
