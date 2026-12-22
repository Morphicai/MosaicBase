import { MigrationInterface, QueryRunner } from "typeorm";

export class CommercePublishedContent1797382800015 implements MigrationInterface {
    async up(runner: QueryRunner) {
        if (!await runner.hasColumn("op_biz_product", "published_content")) {
            await runner.query("ALTER TABLE op_biz_product ADD COLUMN published_content text");
        }
        if (!await runner.hasColumn("op_biz_product", "sales_epoch")) {
            await runner.query("ALTER TABLE op_biz_product ADD COLUMN sales_epoch int NOT NULL DEFAULT 1");
        }
        const rows = await runner.query(`SELECT p.app_key, p.product_code, p.version, p.name, p.translations, p.presentation,
            p.category_key, p.type_key, COALESCE(t.fields, c.fields) AS fields
            FROM op_biz_product p LEFT JOIN op_biz_product_type t ON t.app_key = p.app_key AND t.type_key = p.type_key
            LEFT JOIN op_biz_product_category c ON c.app_key = p.app_key AND c.category_key = p.category_key
            WHERE p.status = 'active' AND p.published_content IS NULL`);
        const marks = runner.connection.options.type === "postgres" ? ["$1", "$2", "$3"] : ["?", "?", "?"];
        for (const row of rows) {
            const snapshot = { revision: row.version, name: row.name, categoryKey: row.category_key, typeKey: row.type_key,
                translations: JSON.parse(row.translations ?? "null"), presentation: JSON.parse(row.presentation ?? "null"),
                fields: row.type_key === "general" ? [] : JSON.parse(row.fields ?? "[]") };
            await runner.query(`UPDATE op_biz_product SET published_content = ${marks[0]}
                WHERE app_key = ${marks[1]} AND product_code = ${marks[2]} AND published_content IS NULL`,
            [JSON.stringify(snapshot), row.app_key, row.product_code]);
        }
    }

    async down(runner: QueryRunner) {
        const rows = await runner.query("SELECT 1 FROM op_biz_product WHERE published_content IS NOT NULL LIMIT 1");
        if (rows.length) throw new Error("Published content must be preserved when rolling back");
        await runner.query("ALTER TABLE op_biz_product DROP COLUMN sales_epoch");
        await runner.query("ALTER TABLE op_biz_product DROP COLUMN published_content");
    }
}
