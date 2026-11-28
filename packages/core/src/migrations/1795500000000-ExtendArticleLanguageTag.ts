import { MigrationInterface, QueryRunner } from "typeorm";

export class ExtendArticleLanguageTag1795500000000 implements MigrationInterface {
    name = "ExtendArticleLanguageTag1795500000000";

    async up(runner: QueryRunner): Promise<void> {
        const table = await runner.getTable("op_sys_article");
        const column = table?.findColumnByName("language");
        if (!column || column.length === "128") return;

        // TypeORM 0.2 drops and recreates a column when its length changes on
        // PostgreSQL or MySQL. An in-place widening preserves both unique keys.
        const type = runner.connection.options.type;
        if (type === "postgres") {
            await runner.query('ALTER TABLE "op_sys_article" ALTER COLUMN "language" TYPE varchar(128)');
        } else if (type === "mysql" || type === "mariadb") {
            await runner.query("ALTER TABLE `op_sys_article` MODIFY COLUMN `language` varchar(128) NOT NULL COMMENT '语言代码，如 zh-CN / en-US'");
        } else {
            const next = column.clone();
            next.length = "128";
            await runner.changeColumn(table, column, next);
        }
    }

    async down(): Promise<void> {
        throw new Error("Narrowing the article language tag could discard valid content languages");
    }
}
