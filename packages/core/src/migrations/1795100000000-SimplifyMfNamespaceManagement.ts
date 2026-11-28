import { MigrationInterface, QueryRunner, Table, TableColumn } from "typeorm";

export class SimplifyMfNamespaceManagement1795100000000 implements MigrationInterface {
    name = "SimplifyMfNamespaceManagement1795100000000";

    async up(runner: QueryRunner): Promise<void> {
        await runner.dropColumn("op_sys_mf_release", "approval");
        await runner.dropTable("op_sys_mf_capability");
        await runner.dropColumns("op_sys_mf_discovery", ["enabled", "revision"]);
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.addColumns("op_sys_mf_discovery", [
            new TableColumn({ name: "enabled", type: "boolean", default: true }),
            new TableColumn({ name: "revision", type: "integer", default: 1 }),
        ]);
        await runner.addColumn("op_sys_mf_release", new TableColumn({ name: "approval", type: "text", isNullable: true }));
        await runner.createTable(new Table({ name: "op_sys_mf_capability", columns: [
            { name: "key", type: "varchar", length: "150", isPrimary: true },
            { name: "producer", type: "varchar", length: "100" },
            { name: "contract", type: "text", isNullable: true },
        ], indices: [{ name: "ix_mf_capability_producer", columnNames: ["producer"] }] }));
    }
}
