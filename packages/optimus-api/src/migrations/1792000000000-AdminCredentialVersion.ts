import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

export class AdminCredentialVersion1792000000000 implements MigrationInterface {
    name = "AdminCredentialVersion1792000000000";
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, "op_sys_user", new TableColumn({ name: "credential_version", type: "integer", default: 0, isNullable: false }));
    }
    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, "op_sys_user", "credential_version");
    }
}
