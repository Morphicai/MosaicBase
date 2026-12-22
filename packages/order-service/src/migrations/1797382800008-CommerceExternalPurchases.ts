import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";

export class CommerceExternalPurchases1797382800008 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumns("op_biz_quote", [
            new TableColumn({ name: "external_request_key", type: "varchar", length: "64", isNullable: true }),
            new TableColumn({ name: "external_purchase", type: "text", isNullable: true }),
        ]);
        await runner.createIndex("op_biz_quote", new TableIndex({
            name: "uq_commerce_external_quote_request", columnNames: ["external_request_key"], isUnique: true,
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropIndex("op_biz_quote", "uq_commerce_external_quote_request");
        await runner.dropColumns("op_biz_quote", ["external_request_key", "external_purchase"]);
    }
}
