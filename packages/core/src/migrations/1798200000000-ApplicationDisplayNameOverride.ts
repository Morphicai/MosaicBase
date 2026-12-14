import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

/** 应用显示名称的后台覆盖值:可空,不回填,不参与声明摘要。 */
export class ApplicationDisplayNameOverride1798200000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, "op_deployable_app",
            new TableColumn({ name: "display_name_override", type: "varchar", length: "128", isNullable: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, "op_deployable_app", "display_name_override");
    }
}
