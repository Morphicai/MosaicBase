import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const TABLE = "op_sys_service_registry";
const COLUMN = "portal_visibility";

/** Zone 主域可见性: primary=默认参与主域分发与导航; mapped-only=仅映射域显式挂载。 */
export class ServiceRegistryPortalVisibility1798800000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(
            runner,
            TABLE,
            new TableColumn({
                name: COLUMN,
                type: "varchar",
                length: "16",
                isNullable: false,
                default: "'primary'",
            }),
        );
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, TABLE, COLUMN);
    }
}
