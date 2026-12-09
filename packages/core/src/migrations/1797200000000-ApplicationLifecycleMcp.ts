import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";
import { DefaultNamingStrategy } from "typeorm/naming-strategy/DefaultNamingStrategy";

const table = "op_deployment";
const commandColumns = ["started_by", "client_command_id"];
const columns = [
    new TableColumn({ name: "client_command_id", type: "varchar", length: "36", isNullable: true }),
    new TableColumn({ name: "command_fingerprint", type: "varchar", length: "64", isNullable: true }),
];
const strategy = new DefaultNamingStrategy();

/** Adds non-secret MCP recovery metadata without changing existing Admin/API deployment rows. */
export class ApplicationLifecycleMcp1797200000000 implements MigrationInterface {
    name = "ApplicationLifecycleMcp1797200000000";

    async up(runner: QueryRunner): Promise<void> {
        for (const column of columns) {
            if (!(await runner.hasColumn(table, column.name))) await runner.addColumn(table, column);
        }
        const name = strategy.indexName(table, commandColumns);
        if (!(await runner.getTable(table))?.indices.some(index => index.name === name)) {
            await runner.createIndex(table, new TableIndex({ name, columnNames: commandColumns, isUnique: true }));
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        const name = strategy.indexName(table, commandColumns);
        if ((await runner.getTable(table))?.indices.some(index => index.name === name)) await runner.dropIndex(table, name);
        for (const column of [...columns].reverse()) {
            if (await runner.hasColumn(table, column.name)) await runner.dropColumn(table, column.name);
        }
    }
}
