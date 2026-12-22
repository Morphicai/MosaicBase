import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

export class CommerceContentApp1797382800012 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumn("op_biz_commerce_app", new TableColumn({
            name: "content_app_key", type: "varchar", length: "64", isNullable: true,
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropColumn("op_biz_commerce_app", "content_app_key");
    }
}
