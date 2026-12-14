import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const columns = [
    new TableColumn({ name: "expected_commit_sha", type: "varchar", length: "40", isNullable: true }),
    new TableColumn({ name: "supplier_acceptance_bound", type: "boolean", default: false }),
    new TableColumn({ name: "source_failure_code", type: "varchar", length: "64", isNullable: true }),
];

export class ApplicationDeliverySource1797800000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        for (const column of columns) await addPortableColumn(runner, "op_deployment", column);
    }

    async down(runner: QueryRunner): Promise<void> {
        for (const column of [...columns].reverse()) await dropPortableColumn(runner, "op_deployment", column.name);
    }
}
