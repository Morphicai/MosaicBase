import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

export class CommerceRecoveryAudit1797382800021 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumn("op_biz_order_event", new TableColumn({
            name: "refund_id", type: "varchar", length: "36", isNullable: true,
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropColumn("op_biz_order_event", "refund_id");
    }
}
