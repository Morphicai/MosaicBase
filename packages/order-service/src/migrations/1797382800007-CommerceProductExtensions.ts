import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

export class CommerceProductExtensions1797382800007 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumn("op_biz_product", new TableColumn({
            name: "extensions", type: "text", isNullable: true,
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropColumn("op_biz_product", "extensions");
    }
}
