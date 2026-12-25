import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";

export class CommerceProviderCreation1797382800016 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumns("op_biz_payment", [
            new TableColumn({ name: "provider_creation_started_at", type: "varchar", length: "24", isNullable: true }),
            new TableColumn({ name: "provider_checkout_released_at", type: "varchar", length: "24", isNullable: true }),
            new TableColumn({ name: "provider_checkout_identity", type: "text", isNullable: true }),
        ]);
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropColumns("op_biz_payment", ["provider_creation_started_at", "provider_checkout_released_at", "provider_checkout_identity"]);
    }
}
