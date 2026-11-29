import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

export class ServiceMenuTextReference1795900000000 implements MigrationInterface {
    name = "ServiceMenuTextReference1795900000000";

    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, "op_sys_service_registry", new TableColumn({
            name: "menu_title_reference", type: "text", isNullable: true,
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, "op_sys_service_registry", "menu_title_reference");
    }
}
