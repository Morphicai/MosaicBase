import { MigrationInterface, QueryRunner, Table, TableColumn, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const columns = {
    op_msg_scene: [
        { name: "revision", type: "integer", default: 1 },
        { name: "variables_json", type: "text", isNullable: true },
        { name: "active_binding_json", type: "text", isNullable: true },
    ],
    op_msg_template_revision: [
        { name: "published", type: "boolean", default: true },
        { name: "layout_revision_id", type: "varchar", length: "36", isNullable: true },
    ],
};

const tables: PortableTableDefinition[] = [
    {
        name: "op_msg_layout_revision",
        columns: [
            { name: "id", type: "varchar", length: "36", isPrimary: true },
            { name: "layout_key", type: "varchar", length: "64" },
            { name: "revision", type: "int" },
            { name: "published", type: "boolean", default: false },
            { name: "header", type: "varchar", length: "200" },
            { name: "footer", type: "varchar", length: "1000" },
        ],
        indices: [{ name: "uq_msg_layout_version", columnNames: ["layout_key", "revision"], isUnique: true }],
    },
    {
        name: "op_msg_scene_grant",
        columns: [
            { name: "scene_key", type: "varchar", length: "64", isPrimary: true },
            { name: "service_id", type: "int", isPrimary: true },
        ],
        foreignKeys: [{
            name: "fk_msg_grant_scene", columnNames: ["scene_key"], referencedTableName: "op_msg_scene",
            referencedColumnNames: ["scene_key"], onDelete: "CASCADE",
        }],
    },
];

export class NotificationSceneBindings1796000300000 implements MigrationInterface {
    name = "NotificationSceneBindings1796000300000";

    async up(runner: QueryRunner) {
        for (const [name, fields] of Object.entries(columns)) {
            const table = await runner.getTable(name);
            for (const field of fields) {
                if (!table?.findColumnByName(field.name)) await runner.addColumn(name, new TableColumn(field));
            }
        }
        await createPortableTables(runner, tables, { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner) {
        await dropPortableTables(runner, tables);
        for (const [name, fields] of Object.entries(columns)) {
            const table = await runner.getTable(name);
            for (const field of [...fields].reverse()) {
                if (table?.findColumnByName(field.name)) await runner.dropColumn(name, field.name);
            }
        }
    }
}
