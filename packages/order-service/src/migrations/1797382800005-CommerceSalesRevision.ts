import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

const table = "op_biz_provider_connection";

export class CommerceSalesRevision1797382800005 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumn(table, new TableColumn({ name: "sales_revision", type: "int", default: 0 }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropColumn(table, "sales_revision");
    }
}
