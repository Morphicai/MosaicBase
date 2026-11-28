import { MigrationInterface, QueryRunner } from "typeorm";
import { updateBy } from "./schema/portable-data";

export class EditableArticleCategories1794500000000 implements MigrationInterface {
    name = "EditableArticleCategories1794500000000";

    async up(queryRunner: QueryRunner): Promise<void> {
        await updateBy(queryRunner, "op_sys_category", "is_built_in", 1, { is_built_in: 0 });
    }

    async down(): Promise<void> {
        // A category may have been edited or deleted. Do not infer which rows to lock again.
    }
}
