import { MigrationInterface, QueryRunner, Table, TableColumn, TableIndex } from "typeorm";

export class CommerceAppMarkets1797382800009 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.createTable(new Table({ name: "op_biz_commerce_app", columns: [
            { name: "app_key", type: "varchar", length: "50", isPrimary: true },
            { name: "applicationKey", type: "varchar", length: "64", isNullable: true },
            { name: "realmKey", type: "varchar", length: "100" },
            { name: "publicOrigin", type: "varchar", length: "255" },
            { name: "shopScope", type: "varchar", length: "50", isNullable: true },
            { name: "shopPath", type: "varchar", length: "64", isNullable: true },
            ...["adminIds", "serviceKeys", "locales", "currencies"].map(name => ({ name, type: "text" })),
            { name: "defaultLocale", type: "varchar", length: "35" },
            { name: "defaultCurrency", type: "varchar", length: "3" },
            { name: "salesEnabled", type: "boolean" },
            { name: "revision", type: "int" },
        ] }));
        await runner.createIndex("op_biz_commerce_app", new TableIndex({
            name: "uq_commerce_shop_scope", columnNames: ["shopScope"], isUnique: true,
        }));
        await runner.createTable(new Table({ name: "op_biz_commerce_app_audit", columns: [
            { name: "id", type: "varchar", length: "36", isPrimary: true },
            { name: "appKey", type: "varchar", length: "50" },
            { name: "actor", type: "varchar", length: "128" },
            { name: "createdAt", type: "varchar", length: "24" },
            { name: "configuration", type: "text" },
        ] }));
        await runner.addColumn("op_biz_product", new TableColumn({ name: "translations", type: "text", isNullable: true }));
        await runner.addColumn("op_biz_channel_binding", new TableColumn({ name: "priceOptions", type: "text", isNullable: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropColumn("op_biz_channel_binding", "priceOptions");
        await runner.dropColumn("op_biz_product", "translations");
        await runner.dropTable("op_biz_commerce_app_audit");
        await runner.dropTable("op_biz_commerce_app");
    }
}
