import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

export class CategoryTranslations1795800000000 implements MigrationInterface {
    name = "CategoryTranslations1795800000000";

    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, "op_sys_category", new TableColumn({ name: "translations", type: "text", isNullable: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, "op_sys_category", "translations");
    }
}
