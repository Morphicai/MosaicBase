import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";

const orderRequestIndex = "uq_commerce_checkout_order_request";

export class CommerceUnifiedCheckout1797382800019 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumns("op_biz_checkout", [
            new TableColumn({ name: "revision", type: "int", default: 1, isNullable: false }),
            new TableColumn({ name: "createdAt", type: "varchar", length: "24", isNullable: true }),
            new TableColumn({ name: "fingerprint", type: "varchar", length: "64", isNullable: true }),
            new TableColumn({ name: "orderRequestHash", type: "varchar", length: "64", isNullable: true }),
            new TableColumn({ name: "handoff", type: "text", isNullable: true }),
        ]);
        await runner.createIndex("op_biz_checkout", new TableIndex({
            name: orderRequestIndex,
            columnNames: ["appKey", "realmKey", "userId", "orderRequestHash"],
            isUnique: true,
        }));
        await runner.addColumn("op_biz_provider_connection", new TableColumn({
            name: "execution_origins",
            type: "text",
            isNullable: true,
        }));
        await runner.addColumn("op_biz_commerce_app", new TableColumn({
            name: "legacyOneTimeEnabled",
            type: "boolean",
            default: true,
            isNullable: false,
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropColumn("op_biz_commerce_app", "legacyOneTimeEnabled");
        await runner.dropColumn("op_biz_provider_connection", "execution_origins");
        await runner.dropIndex("op_biz_checkout", orderRequestIndex);
        await runner.dropColumns("op_biz_checkout", ["handoff", "orderRequestHash", "fingerprint", "createdAt", "revision"]);
    }
}
