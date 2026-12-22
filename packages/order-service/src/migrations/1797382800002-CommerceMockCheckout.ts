import { MigrationInterface, QueryRunner, Table, TableColumn, TableIndex } from "typeorm";

export class CommerceMockCheckout1797382800002 implements MigrationInterface {
    async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.addColumns("op_biz_payment", [
            new TableColumn({ name: "receipt_evidence", type: "text", isNullable: true }),
            new TableColumn({ name: "verification", type: "varchar", length: "10", isNullable: true }),
        ]);
        await queryRunner.createTable(new Table({ name: "op_biz_provider_transaction", columns: [
            { name: "provider_code", type: "varchar", length: "50", isPrimary: true },
            { name: "mode", type: "varchar", length: "8", isPrimary: true },
            { name: "account_id", type: "varchar", length: "96", isPrimary: true },
            { name: "external_ref", type: "varchar", length: "192", isPrimary: true },
            { name: "payment_id", type: "varchar", length: "36" },
        ] }));
        await queryRunner.createTable(new Table({ name: "op_biz_provider_notification", columns: [
            { name: "connection_id", type: "varchar", length: "80", isPrimary: true },
            { name: "event_id", type: "varchar", length: "36", isPrimary: true },
            { name: "app_key", type: "varchar", length: "50" },
            { name: "notification", type: "text" },
            { name: "attempts", type: "int" },
            { name: "next_attempt_at", type: "varchar", length: "24" },
            { name: "processed_at", type: "varchar", length: "24", isNullable: true },
        ], indices: [{ name: "ix_commerce_notification_work", columnNames: ["processed_at", "next_attempt_at"] }] }));
        const externalId = (await queryRunner.getTable("op_biz_refund"))!.findColumnByName("external_refund_id")!;
        const nullableId = externalId.clone();
        nullableId.isNullable = true;
        await queryRunner.changeColumn("op_biz_refund", externalId, nullableId);
        await queryRunner.createIndex("op_biz_refund", new TableIndex({ name: "uq_commerce_refund_request",
            columnNames: ["order_no", "request_id"], isUnique: true }));
    }

    async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.dropIndex("op_biz_refund", "uq_commerce_refund_request");
        const externalId = (await queryRunner.getTable("op_biz_refund"))!.findColumnByName("external_refund_id")!;
        const requiredId = externalId.clone();
        requiredId.isNullable = false;
        await queryRunner.changeColumn("op_biz_refund", externalId, requiredId);
        await queryRunner.dropTable("op_biz_provider_notification");
        await queryRunner.dropTable("op_biz_provider_transaction");
        await queryRunner.dropColumns("op_biz_payment", ["receipt_evidence", "verification"]);
    }
}
