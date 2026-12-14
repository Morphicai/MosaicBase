import { MigrationInterface, QueryRunner, TableColumn } from "typeorm";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

const columns = [
    ["op_deploy_target", { name: "private_origins_json", type: "text" }],
    ["op_deployable_app", { name: "private_origin_bindings_json", type: "text" }],
    ["op_deployment", { name: "private_origin_url", type: "varchar", length: "255" }],
] as const;

export class PrivateDeploymentOrigins1798000000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        for (const [table, column] of columns)
            await addPortableColumn(runner, table, new TableColumn({ ...column, isNullable: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        for (const [table, column] of [...columns].reverse()) await dropPortableColumn(runner, table, column.name);
    }
}
