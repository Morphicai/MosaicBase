import { MigrationInterface, QueryRunner, Table, TableColumn, TableIndex } from "typeorm";

export class CommerceCheckout1797382800018 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumns("op_biz_commerce_app", [
            new TableColumn({ name: "checkoutPath", type: "varchar", length: "64", isNullable: true }),
            new TableColumn({ name: "checkoutReturnBinding", type: "varchar", length: "64", isNullable: true }),
            new TableColumn({ name: "checkoutReturnPath", type: "varchar", length: "255", isNullable: true }),
        ]);
        await runner.addColumn("op_biz_quote", new TableColumn({
            name: "checkout_session_id", type: "varchar", length: "36", isNullable: true,
        }));
        await runner.createTable(new Table({
            name: "op_biz_checkout",
            columns: [
                { name: "sessionId", type: "varchar", length: "36", isPrimary: true },
                { name: "requestKey", type: "varchar", length: "64" },
                { name: "appKey", type: "varchar", length: "50" },
                { name: "realmKey", type: "varchar", length: "100" },
                { name: "userId", type: "varchar", length: "128" },
                { name: "productCode", type: "varchar", length: "80" },
                { name: "source", type: "text" },
                { name: "quoteId", type: "varchar", length: "36", isNullable: true },
                { name: "orderNo", type: "varchar", length: "36", isNullable: true },
                { name: "expiresAt", type: "varchar", length: "24" },
            ],
        }));
        await runner.createIndices("op_biz_checkout", [
            new TableIndex({ name: "uq_commerce_checkout_request", columnNames: ["requestKey"], isUnique: true }),
            new TableIndex({ name: "uq_commerce_checkout_order", columnNames: ["orderNo"], isUnique: true }),
        ]);
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropTable("op_biz_checkout");
        await runner.dropColumn("op_biz_quote", "checkout_session_id");
        await runner.dropColumns("op_biz_commerce_app", ["checkoutReturnBinding", "checkoutReturnPath", "checkoutPath"]);
    }
}
