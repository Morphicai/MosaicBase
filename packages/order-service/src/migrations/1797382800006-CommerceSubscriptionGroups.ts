import { MigrationInterface, QueryRunner, Table, TableColumn } from "typeorm";

export class CommerceSubscriptionGroups1797382800006 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.addColumn("op_biz_product", new TableColumn({
            name: "subscription_group", type: "varchar", length: "60", isNullable: true,
        }));
        await runner.createTable(new Table({ name: "op_biz_subscription_group_slot", columns: [
            { name: "key", type: "varchar", length: "64", isPrimary: true },
            { name: "order_no", type: "varchar", length: "36" },
        ] }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropTable("op_biz_subscription_group_slot");
        await runner.dropColumn("op_biz_product", "subscription_group");
    }
}
