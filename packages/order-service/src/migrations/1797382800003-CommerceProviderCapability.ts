import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

export class CommerceProviderCapability1797382800003 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumn("op_biz_provider_connection", new TableColumn({ name: "capability", type: "text", isNullable: true }));
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumn("op_biz_provider_connection", "capability");
    }
}
