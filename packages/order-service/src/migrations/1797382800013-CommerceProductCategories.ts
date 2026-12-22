import { MigrationInterface, QueryRunner, Table, TableColumn, TableForeignKey } from "typeorm";

export class CommerceProductCategories1797382800013 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.createTable(new Table({ name: "op_biz_product_category", columns: [
            { name: "app_key", type: "varchar", length: "50", isPrimary: true },
            { name: "category_key", type: "varchar", length: "60", isPrimary: true },
            { name: "name", type: "varchar", length: "160" },
            { name: "sort_order", type: "int" },
            { name: "revision", type: "int" },
            { name: "fields", type: "text" },
        ] }));
        await runner.addColumns("op_biz_product", [
            new TableColumn({ name: "category_key", type: "varchar", length: "60", isNullable: true }),
            new TableColumn({ name: "category_revision", type: "int", isNullable: true }),
            new TableColumn({ name: "presentation", type: "text", isNullable: true }),
        ]);
        await runner.createForeignKey("op_biz_product", new TableForeignKey({
            name: "fk_commerce_product_category",
            columnNames: ["app_key", "category_key"],
            referencedTableName: "op_biz_product_category",
            referencedColumnNames: ["app_key", "category_key"],
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropForeignKey("op_biz_product", "fk_commerce_product_category");
        await runner.dropColumns("op_biz_product", ["category_key", "category_revision", "presentation"]);
        await runner.dropTable("op_biz_product_category");
    }
}
