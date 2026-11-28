import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

export class AdminPasswordRecovery1792700000000 implements MigrationInterface {
    name = "AdminPasswordRecovery1792700000000";
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, "op_sys_user", new TableColumn({ name: "must_change_password", type: "boolean", default: "FALSE", isNullable: false }));
        // Epoch milliseconds, consistent with op_auth_state; all lookups use user PK.
        await addPortableColumn(runner, "op_sys_user", new TableColumn({ name: "temporary_password_expires_at", type: "bigint", isNullable: true }));
    }
    async down(runner: QueryRunner): Promise<void> {
        await dropPortableColumn(runner, "op_sys_user", "temporary_password_expires_at");
        await dropPortableColumn(runner, "op_sys_user", "must_change_password");
    }
}
