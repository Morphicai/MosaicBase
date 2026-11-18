import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";
import { DefaultNamingStrategy } from "typeorm/naming-strategy/DefaultNamingStrategy";

const table = "op_deployment";
const integration = "op_deploy_integration";
const integrationChanges = [
    new TableColumn({ name: "deployed_attempt_id", type: "bigint", isNullable: true }),
    new TableColumn({ name: "approved_grant_reasons_json", type: "text", isNullable: true }),
];
const group = ["app_id", "target_id", "env_name"];
const strategy = new DefaultNamingStrategy();
const changes = [
    new TableColumn({ name: "attempt_phase", type: "varchar", length: "16", default: "'legacy'" }),
    new TableColumn({ name: "active_key", type: "varchar", length: "128", isNullable: true }),
    new TableColumn({ name: "manifest_digest", type: "varchar", length: "64", isNullable: true }),
    new TableColumn({ name: "manifest_snapshot_json", type: "text", isNullable: true }),
    new TableColumn({ name: "source_revision", type: "varchar", length: "128", isNullable: true }),
    new TableColumn({ name: "supplier_console_url", type: "varchar", length: "2048", isNullable: true }),
];

export class DeploymentAttempts1793400000000 implements MigrationInterface {
    name = "DeploymentAttempts1793400000000";

    async up(runner: QueryRunner): Promise<void> {
        for (const column of integrationChanges) {
            if (!(await runner.hasColumn(integration, column.name))) await runner.addColumn(integration, column);
        }
        for (const column of changes) {
            if (!(await runner.hasColumn(table, column.name))) await runner.addColumn(table, column);
        }
        const groupName = strategy.indexName(table, group);
        const old = (await runner.getTable(table))?.indices.find(i => i.name === groupName);
        if (old?.isUnique) await runner.dropIndex(table, old);
        if (!old || old.isUnique) await runner.createIndex(table, new TableIndex({ name: groupName, columnNames: group }));
        const activeName = strategy.indexName(table, ["active_key"]);
        if (!(await runner.getTable(table))?.indices.some(i => i.name === activeName)) {
            await runner.createIndex(table, new TableIndex({ name: activeName, columnNames: ["active_key"], isUnique: true }));
        }
    }

    async down(runner: QueryRunner): Promise<void> {
        // Reverse only before the new history is in use. Never discard deployment records during rollback.
        if ((await runner.query(`SELECT deployment_id FROM ${table} WHERE attempt_phase <> 'legacy' LIMIT 1`)).length)
            throw new Error("Cannot reverse deployment attempts after recording new deployments");
        for (const column of [...integrationChanges].reverse()) await runner.dropColumn(integration, column.name);
        for (const column of [...changes].reverse()) await runner.dropColumn(table, column.name);
        const groupName = strategy.indexName(table, group);
        await runner.dropIndex(table, groupName);
        await runner.createIndex(table, new TableIndex({ name: groupName, columnNames: group, isUnique: true }));
    }
}
