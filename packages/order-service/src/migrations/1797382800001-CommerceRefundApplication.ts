import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

export class CommerceRefundApplication1797382800001 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumns("op_biz_refund", [
            new TableColumn({ name: "request_id", type: "varchar", length: "36", isNullable: true }),
            new TableColumn({ name: "reason", type: "varchar", length: "160", isNullable: true }),
            new TableColumn({ name: "requested_by", type: "varchar", length: "128", isNullable: true }),
        ]);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumns("op_biz_refund", ["request_id", "reason", "requested_by"]);
    }
}
