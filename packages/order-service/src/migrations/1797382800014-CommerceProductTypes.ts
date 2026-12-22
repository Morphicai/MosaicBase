import { MigrationInterface, QueryRunner, Table } from "typeorm";

function legacyKey(runner: QueryRunner, column: string) {
    return ["mysql", "mariadb"].includes(runner.connection.options.type)
        ? `CONCAT('legacy-', ${column})` : `('legacy-' || ${column})`;
}

export class CommerceProductTypes1797382800014 implements MigrationInterface {
    async up(runner: QueryRunner) {
        await runner.createTable(new Table({ name: "op_biz_product_type", columns: [
            { name: "app_key", type: "varchar", length: "50", isPrimary: true },
            { name: "type_key", type: "varchar", length: "80", isPrimary: true },
            { name: "name", type: "varchar", length: "160" },
            { name: "revision", type: "int" },
            { name: "fields", type: "text" },
            { name: "subscriptions", type: "boolean" },
            { name: "default_delivery_service", type: "varchar", length: "80", isNullable: true },
        ] }), true);
        for (const [table, name] of [["op_biz_product", "type_key"], ["op_biz_product_category", "default_type_key"]]) {
            if (!await runner.hasColumn(table, name)) {
                await runner.query(`ALTER TABLE ${table} ADD COLUMN ${name} varchar(80)`);
            }
        }
        await runner.query(`INSERT INTO op_biz_product_type (app_key, type_key, name, revision, fields, subscriptions)
            SELECT c.app_key, ${legacyKey(runner, "c.category_key")}, c.name, c.revision, c.fields, TRUE
            FROM op_biz_product_category c
            WHERE c.fields <> '[]' AND c.default_type_key IS NULL AND NOT EXISTS (
                SELECT 1 FROM op_biz_product_type t WHERE t.app_key = c.app_key AND t.type_key = ${legacyKey(runner, "c.category_key")}
            )`);
        await runner.query(`UPDATE op_biz_product SET type_key = ${legacyKey(runner, "category_key")}
            WHERE type_key IS NULL AND EXISTS (SELECT 1 FROM op_biz_product_type t
                WHERE t.app_key = op_biz_product.app_key AND t.type_key = ${legacyKey(runner, "op_biz_product.category_key")})`);
        await runner.query("UPDATE op_biz_product SET type_key = 'general' WHERE type_key IS NULL AND presentation IS NULL");
        await runner.query(`UPDATE op_biz_product_category SET default_type_key = ${legacyKey(runner, "category_key")}
            WHERE default_type_key IS NULL AND EXISTS (SELECT 1 FROM op_biz_product_type t
                WHERE t.app_key = op_biz_product_category.app_key AND t.type_key = ${legacyKey(runner, "op_biz_product_category.category_key")})`);
    }

    async down(runner: QueryRunner) {
        const [{ total }] = await runner.query(`SELECT COUNT(*) AS total FROM op_biz_product p
            WHERE p.type_key IS NOT NULL AND NOT (p.type_key = 'general' AND p.presentation IS NULL) AND (p.category_key IS NULL OR p.type_key <> ${legacyKey(runner, "p.category_key")}
                OR NOT EXISTS (SELECT 1 FROM op_biz_product_category c JOIN op_biz_product_type t
                    ON t.app_key = c.app_key AND t.type_key = p.type_key
                    WHERE c.app_key = p.app_key AND c.category_key = p.category_key AND c.fields = t.fields))`);
        const [{ custom }] = await runner.query(`SELECT COUNT(*) AS custom FROM op_biz_product_type t
            WHERE NOT EXISTS (SELECT 1 FROM op_biz_product_category c WHERE c.app_key = t.app_key
                AND t.type_key = ${legacyKey(runner, "c.category_key")} AND c.fields = t.fields
                AND c.name = t.name AND c.revision = t.revision AND t.subscriptions = TRUE AND t.default_delivery_service IS NULL)`);
        const [{ defaults }] = await runner.query(`SELECT COUNT(*) AS defaults FROM op_biz_product_category c
            WHERE (c.default_type_key IS NOT NULL AND c.default_type_key <> ${legacyKey(runner, "c.category_key")})
                OR (c.default_type_key IS NULL AND EXISTS (SELECT 1 FROM op_biz_product_type t
                    WHERE t.app_key = c.app_key AND t.type_key = ${legacyKey(runner, "c.category_key")}))`);
        if (Number(total) || Number(custom) || Number(defaults)) throw new Error("Product types contain data incompatible with the legacy catalog");
        await runner.query("ALTER TABLE op_biz_product DROP COLUMN type_key");
        await runner.query("ALTER TABLE op_biz_product_category DROP COLUMN default_type_key");
        await runner.dropTable("op_biz_product_type");
    }
}
