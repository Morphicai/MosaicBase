import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

export class CommerceCheckoutEntry1797382800017 implements MigrationInterface {
    async up(runner: QueryRunner) {
        await runner.addColumn("op_biz_payment", new TableColumn({ name: "checkout_entry", type: "text", isNullable: true }));
    }

    async down(runner: QueryRunner) {
        await runner.dropColumn("op_biz_payment", "checkout_entry");
    }
}
