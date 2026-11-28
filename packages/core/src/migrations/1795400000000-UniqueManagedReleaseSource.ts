import { MigrationInterface, QueryRunner, TableIndex } from "typeorm";

const table = "op_deploy_code_source";
const columnNames = ["managed_repository_id"];

export class UniqueManagedReleaseSource1795400000000 implements MigrationInterface {
    name = "UniqueManagedReleaseSource1795400000000";

    async up(runner: QueryRunner) {
        const schema = await runner.getTable(table);
        if (!schema?.indices.some(index => index.name === "uq_code_source_managed_repo")) {
            await runner.createIndex(table, new TableIndex({ name: "uq_code_source_managed_repo", columnNames, isUnique: true }));
        }
        if (schema?.indices.some(index => index.name === "idx_code_source_managed_repo"))
            await runner.dropIndex(table, "idx_code_source_managed_repo");
    }

    async down(runner: QueryRunner) {
        const schema = await runner.getTable(table);
        if (!schema?.indices.some(index => index.name === "idx_code_source_managed_repo")) {
            await runner.createIndex(table, new TableIndex({ name: "idx_code_source_managed_repo", columnNames }));
        }
        if (schema?.indices.some(index => index.name === "uq_code_source_managed_repo"))
            await runner.dropIndex(table, "uq_code_source_managed_repo");
    }
}
