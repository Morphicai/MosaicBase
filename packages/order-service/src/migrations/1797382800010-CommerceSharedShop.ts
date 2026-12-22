import { MigrationInterface, QueryRunner, TableIndex } from "typeorm";

export class CommerceSharedShop1797382800010 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.dropIndex("op_biz_commerce_app", "uq_commerce_shop_scope");
        await runner.createIndex("op_biz_commerce_app", new TableIndex({
            name: "ix_commerce_shop_scope", columnNames: ["shopScope"],
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.createIndex("op_biz_commerce_app", new TableIndex({
            name: "uq_commerce_shop_scope", columnNames: ["shopScope"], isUnique: true,
        }));
        await runner.dropIndex("op_biz_commerce_app", "ix_commerce_shop_scope");
    }
}
